import { db } from "../db.js";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";

export const storeMasterFields = [
  "Year",
  "BranchName",
  "RegionName",
  "ASMArea",
  "SOTerritory",
  "RdCode",
  "RDName",
  "TownClass",
  "Town",
  "RDTYPE",
  "OutletCode",
  "OutletCodeRD",
  "OutletName",
  "ActiveFrom",
  "Activeto",
  "RE",
  "Wholesale Type",
  "Sub Stockist Type",
  "VisiCooler",
  "visiDate",
  "VisiCooler2",
  "VisiDate2",
  "PP",
  "DatePP",
  "Mature VC",
  "CTU Type",
  "CatMan",
  "Candy Gum Dispenser",
  "Barrows Hotzone Unit",
  "SMD",
  "BeatName",
  "PcCode",
  "PcUID",
  "PcName",
];
export const storeDates = [
  "ActiveFrom",
  "Activeto",
  "visiDate",
  "VisiDate2",
  "DatePP",
];
export const ly = Array.from({ length: 12 }, (_, i) => "LY_M" + (i + 1));
export const cm = Array.from({ length: 12 }, (_, i) => "CM_" + (i + 1));
export const growth = "YTD Groth";
// Store Sales workbooks identify outlets by the business-facing OutletCode.
// OutletUID remains accepted during import for older workbooks, but is not
// included in the new template/export.
export const storeSalesFields = ["OutletCode", "Year", ...ly, ...cm, growth];

const aliases = {
  Soterritory: "SOTerritory",
  RDCode: "RdCode",
  Visicooler: "VisiCooler",
  Visidate: "visiDate",
  ActiveTo: "Activeto",
  "YTD Growth": growth,
  YTDGrowth: growth,
};
export function storeHeader(header) {
  return header.map((key) => aliases[key] ?? key);
}
const validYear = (value) => /^\d{4}$/.test(value || "") && +value >= 1901;
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
};

export async function resolveStores(rows, kind, { identityOnly = false } = {}) {
  const uids = [
    ...new Set(
      rows
        .flatMap(({ data: r }) => [r.OutletUID, r.OutletCode])
        .filter(Boolean),
    ),
  ];
  const codes = [
    ...new Set(
      rows
        .flatMap(({ data: r }) => [r.OutletUID, r.OutletCode, r.OutletCodeRD])
        .filter(Boolean),
    ),
  ];
  const outlets =
    await db.$queryRaw`SELECT "outletUid","outletCodeRd","sourceFields"->>'OutletCode' AS code
    FROM "Outlet" WHERE "outletUid"=ANY(${[...uids, ...codes]}::text[])
      OR "outletCodeRd"=ANY(${codes}::text[]) OR ("sourceFields"->>'OutletCode')=ANY(${codes}::text[])`;
  const byUid = new Map(outlets.map((row) => [row.outletUid, row]));
  const byCode = new Map();
  for (const row of outlets)
    for (const key of [row.outletUid, row.outletCodeRd, row.code].filter(
      Boolean,
    )) {
      if (!byCode.has(key)) byCode.set(key, new Set());
      byCode.get(key).add(row.outletUid);
    }
  const errors = [],
    seen = new Set();
  for (const { line, data: r } of rows) {
    const error = (message) => errors.push({ row: line, message });
    if (kind === "store-sales") {
      const outletKey = r.OutletCode || r.OutletUID;
      const matches = byUid.has(outletKey)
        ? new Set([outletKey])
        : byCode.get(outletKey) ?? new Set();
      if (matches.size !== 1) {
        error(
          matches.size > 1
            ? "OutletCode matches multiple stores. Use a unique OutletCode."
            : "OutletCode was not found. Import Store Master first.",
        );
      } else {
        // Persist the canonical OutletUID foreign key even when the workbook
        // was keyed by OutletCode (or an older OutletUID column containing a code).
        r.OutletUID = matches.values().next().value;
      }
      if (identityOnly) continue;
      if (!validYear(r.Year))
        error("Year is required and must be a four-digit calendar year.");
      const key = JSON.stringify([r.OutletUID, r.Year]);
      if (seen.has(key)) error("This outlet and year appear more than once.");
      seen.add(key);
      if (![...ly, ...cm].some((field) => r[field]))
        error("Enter at least one monthly amount.");
      for (const field of [...ly, ...cm, growth]) {
        if (r[field] && !/^[+-]?\d{1,16}(?:\.\d{1,2})?$/.test(r[field]))
          error(field + " must be a number with at most two decimal places.");
      }
      continue;
    }
    const matches = new Set(
      [r.OutletCode, r.OutletCodeRD].flatMap((code) => [
        ...(byCode.get(code) ?? []),
      ]),
    );
    if (r.OutletUID) {
      if ([...matches].some((id) => id !== r.OutletUID))
        error("This outlet code is already linked to a different OutletUID.");
    } else {
        if (matches.size > 1)
        error(
          "Outlet codes match multiple stores. Provide an OutletUID and unique codes.",
        );
      r.OutletUID =
        matches.values().next().value || r.OutletCodeRD || r.OutletCode;
    }
    if (!r.OutletUID || (!identityOnly && seen.has(r.OutletUID)))
      error("Store identifier is missing or repeated.");
    if (identityOnly) continue;
    seen.add(r.OutletUID);
    if (r.Year && !validYear(r.Year))
      error("Year must be a four-digit calendar year.");
    for (const field of storeDates)
      if (r[field] && !validDate(r[field]))
        error(field + " must use YYYY-MM-DD.");
    if (
      validDate(r.ActiveFrom) &&
      validDate(r.Activeto) &&
      r.ActiveFrom > r.Activeto
    )
      error("Activeto precedes ActiveFrom.");
  }
  return errors;
}
export async function saveStores(tx, rows) {
  const entries = rows.map(({ data, line }) => {
    const latitude = data.Latitude ? Number(data.Latitude) : null;
    const longitude = data.Longitude ? Number(data.Longitude) : null;
    if (!Number.isFinite(latitude ?? 0) || !Number.isFinite(longitude ?? 0))
      throw Object.assign(new Error(`Excel row ${line}: Latitude and Longitude must be numbers.`), { status: 422 });
    return {
      outletUid: data.OutletUID,
      outletName: data.OutletName,
      outletCodeRd: data.OutletCodeRD || null,
      branchName: data.BranchName,
      regionName: data.RegionName,
      asmArea: data.ASMArea,
      soTerritory: data.SOTerritory,
      rdCode: data.RdCode || null,
      state: data.State || null,
      beatName: data.BeatName || null,
      latitude,
      longitude,
      recordType: data.RecordType || "",
      sourceFields: Object.fromEntries(
        [...storeMasterFields, "OutletPhone"]
          .filter((key) => Object.hasOwn(data, key))
          .map((key) => [key, data[key] || null]),
      ),
    };
  });
  const rdCodes = [...new Set(entries.map(({ rdCode }) => rdCode).filter(Boolean))];
  if (rdCodes.length) {
    const distributors = await tx.distributor.findMany({
      where: { rdCode: { in: rdCodes } }, select: { rdCode: true },
    });
    const known = new Set(distributors.map(({ rdCode }) => rdCode));
    const missing = entries.findIndex(({ rdCode }) => rdCode && !known.has(rdCode));
    if (missing !== -1)
      throw Object.assign(new Error(`Excel row ${rows[missing].line}: RdCode was not found. Import RD Master first or leave RdCode blank.`), { status: 422 });
  }

  const hierarchies = new Map();
  for (const { branchName, regionName, asmArea, soTerritory } of entries) {
    const hierarchy = { branchName, regionName, asmArea, soTerritory };
    hierarchies.set(JSON.stringify(hierarchy), hierarchy);
  }
  const territories = [...hierarchies.values()];
  for (let offset = 0; offset < territories.length; offset += 1000) {
    await tx.territory.createMany({
      data: territories.slice(offset, offset + 1000).map((hierarchy) => ({ id: randomUUID(), ...hierarchy })),
      skipDuplicates: true,
    });
  }

  // The workbook has one header, so presence flags apply to every row.
  const header = rows[0].data;
  const hasCoordinates = Object.hasOwn(header, "Latitude");
  const batches = [];
  const occurrences = new Map();
  for (const entry of entries) {
    const index = occurrences.get(entry.outletUid) ?? 0;
    (batches[index] ??= []).push(entry);
    occurrences.set(entry.outletUid, index + 1);
  }
  for (const batch of batches) {
    await tx.$executeRaw`
      WITH incoming AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS r(
          "outletUid" text, "outletName" text, "outletCodeRd" text,
          "branchName" text, "regionName" text, "asmArea" text, "soTerritory" text,
          "rdCode" text, state text, "beatName" text, latitude double precision,
          longitude double precision, "recordType" text, "sourceFields" jsonb
        )
      )
      INSERT INTO "Outlet" AS o (
        "outletUid", "outletName", "outletCodeRd", "territoryId", "rdCode", state,
        "beatName", latitude, longitude, "recordType", "sourceFields"
      )
      SELECT r."outletUid", r."outletName", r."outletCodeRd", t.id, r."rdCode",
        r.state, r."beatName", r.latitude, r.longitude,
        coalesce(nullif(r."recordType", ''), 'Imported'), r."sourceFields"
      FROM incoming r JOIN "Territory" t USING ("branchName", "regionName", "asmArea", "soTerritory")
      ORDER BY r."outletUid"
      ON CONFLICT ("outletUid") DO UPDATE SET
        "outletName" = excluded."outletName",
        "territoryId" = excluded."territoryId",
        "outletCodeRd" = CASE WHEN ${Object.hasOwn(header, "OutletCodeRD")} THEN excluded."outletCodeRd" ELSE o."outletCodeRd" END,
        "rdCode" = CASE WHEN ${Object.hasOwn(header, "RdCode")} THEN excluded."rdCode" ELSE o."rdCode" END,
        state = CASE WHEN ${Object.hasOwn(header, "State")} THEN excluded.state ELSE o.state END,
        "beatName" = CASE WHEN ${Object.hasOwn(header, "BeatName")} THEN excluded."beatName" ELSE o."beatName" END,
        latitude = CASE WHEN ${hasCoordinates} THEN excluded.latitude ELSE o.latitude END,
        longitude = CASE WHEN ${hasCoordinates} THEN excluded.longitude ELSE o.longitude END,
        "locationVerified" = CASE WHEN ${hasCoordinates} AND
          (o.latitude IS DISTINCT FROM excluded.latitude OR o.longitude IS DISTINCT FROM excluded.longitude)
          THEN NULL ELSE o."locationVerified" END,
        "recordType" = coalesce((SELECT nullif(r."recordType", '') FROM incoming r WHERE r."outletUid" = excluded."outletUid"), o."recordType"),
        "sourceFields" = o."sourceFields" || excluded."sourceFields"`;
  }
}

export async function saveStoreSales(tx, r) {
  const values = (fields) =>
    Prisma.sql`ARRAY[${Prisma.join(fields.map((key) => Prisma.sql`${r[key] || null}::numeric`))}]`;
  await tx.$executeRaw`INSERT INTO "StoreSalesReport" ("outletUid",year,ly,cm,growth)
    VALUES(${r.OutletUID},${r.Year}::int,${values(ly)},${values(cm)},${r[growth] || null}::numeric)
    ON CONFLICT ("outletUid",year) DO UPDATE SET ly=EXCLUDED.ly,cm=EXCLUDED.cm,growth=EXCLUDED.growth`;
}

export async function storeSalesExport(pagination) {
  const rows =
    await db.$queryRaw`SELECT coalesce(o."sourceFields"->>'OutletCode',o."outletCodeRd",r."outletUid") AS "OutletCode",
    r.year AS "Year",r.ly::text[] AS ly,r.cm::text[] AS cm,r.growth::text AS growth
    FROM "StoreSalesReport" r JOIN "Outlet" o ON o."outletUid"=r."outletUid"
    ORDER BY "OutletCode",r.year DESC ${pagination}`;
  return rows.map((row) => ({
    OutletCode: row.OutletCode,
    Year: row.Year,
    ...Object.fromEntries(ly.map((key, index) => [key, row.ly[index]])),
    ...Object.fromEntries(cm.map((key, index) => [key, row.cm[index]])),
    [growth]: row.growth,
  }));
}

export async function importedStoreSales(outletUid) {
  const records =
    await db.$queryRaw`SELECT DISTINCT ON(period) period,amount FROM (
    SELECT make_date(r.year-v.lag_years,i.month,1) AS period,v.amount,v.lag_years
    FROM "StoreSalesReport" r CROSS JOIN generate_series(1,12) i(month)
    CROSS JOIN LATERAL (VALUES (0,r.cm[i.month]),(1,r.ly[i.month])) v(lag_years,amount)
    WHERE r."outletUid"=${outletUid} AND v.amount IS NOT NULL
  ) reported ORDER BY period DESC,lag_years ASC`;
  const growth = await db.$queryRaw`SELECT year,growth FROM "StoreSalesReport"
    WHERE "outletUid"=${outletUid} AND growth IS NOT NULL ORDER BY year DESC`;
  return { records, growth };
}
