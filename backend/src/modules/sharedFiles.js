import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 },
}).single('file');

function readUpload(req, res, next) {
  upload(req, res, error => {
    if (error?.code === 'LIMIT_FILE_SIZE')
      return res.status(413).json({ error: 'Shared files can be up to 10 MB.' });
    next(error);
  });
}

export function registerSharedFiles(router, wrap, audit) {
  router.get('/files', wrap(async (req, res) => {
    const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page);
    const [rows, [{ total }]] = await Promise.all([
      db.$queryRaw`SELECT f.id, f.name, f.size, f."createdAt", e.name AS uploader
        FROM "SharedFile" f LEFT JOIN "Employee" e ON e.id = f."uploadedBy"
        ORDER BY f."createdAt" DESC, f.id DESC LIMIT 10 OFFSET ${(page - 1) * 10}`,
      db.$queryRaw`SELECT count(*)::int AS total FROM "SharedFile"`,
    ]);
    res.json({ items: rows, total, hasMore: page * 10 < total });
  }));

  router.post('/files', readUpload, wrap(async (req, res) => {
    const file = req.file;
    if (!file?.size) return res.status(400).json({ error: 'Choose a nonempty file.' });
    const name = file.originalname.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 255) || 'download';
    const id = randomUUID();
    await db.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO "SharedFile" (id, name, size, content, "uploadedBy")
        VALUES (${id}::uuid, ${name}, ${file.size}, ${file.buffer}, ${req.employee.id}::uuid)`;
      await audit(tx, req, 'Shared file uploaded', 'SharedFile', id, name);
    });
    res.status(201).json({ id, name, size: file.size });
  }));

  router.get('/files/:id/download', wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [file] = await db.$queryRaw`SELECT name, content FROM "SharedFile" WHERE id = ${id}::uuid`;
    if (!file) return res.status(404).json({ error: 'File not found.' });
    res.attachment(file.name).type('application/octet-stream').send(Buffer.from(file.content));
  }));
}
