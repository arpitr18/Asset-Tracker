import React, { useCallback, useState } from 'react';
import { api } from '../services/api.js';
import { useResource } from '../lib/useResource.js';
import { Empty, LoadState, Notice, Panel, Table } from '../components/Ui.jsx';
import { Pager, RecordCount } from '../components/Pager.jsx';
import { downloadBlob, formatDate } from '../utils/format.js';

export function SharedFiles({ dateFormat }) {
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const loader = useCallback(signal => api('/admin/files?page=' + page, { signal }), [page]);
  const files = useResource(loader);

  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setUploading(true);
    setError('');
    setSuccess('');
    try {
      const file = await api('/admin/files', { method: 'POST', data: new FormData(form) });
      form.reset();
      setSuccess(`${file.name} uploaded.`);
      if (page === 1) files.refresh();
      else setPage(1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setUploading(false);
    }
  }

  async function download(file) {
    setDownloading(file.id);
    setError('');
    try {
      const blob = await api(`/admin/files/${file.id}/download`, { file: true });
      downloadBlob(blob, file.name);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setDownloading(null);
    }
  }

  return <Panel title="Shared Files" icon="files">
    <Notice error={error} success={success}/>
    <form className="actions" onSubmit={upload}>
      <input type="file" name="file" aria-label="Choose file to share" required disabled={uploading}/>
      <button type="submit" className="button" disabled={uploading}>{uploading ? 'Uploading…' : 'Upload file'}</button>
      <small className="muted">Up to 10 MB per file</small>
    </form>
    <LoadState resource={files}/>
    <RecordCount total={files.data?.total}/>
    <Table columns={['File', 'Size', 'Uploaded by', 'Uploaded', '']}>
      {files.data?.items.map(file => <tr key={file.id}>
        <td>{file.name}</td>
        <td>{Math.ceil(file.size / 1024).toLocaleString('en-IN')} KB</td>
        <td>{file.uploader ?? '—'}</td>
        <td>{formatDate(file.createdAt, dateFormat, true)}</td>
        <td><button className="ghost" disabled={downloading !== null} onClick={() => download(file)}>
          {downloading === file.id ? 'Downloading…' : 'Download'}
        </button></td>
      </tr>)}
    </Table>
    {files.data?.items.length === 0 && <Empty>No files have been shared yet.</Empty>}
    <Pager page={page} setPage={setPage} total={files.data?.total} busy={files.busy} hasMore={files.data?.hasMore}/>
  </Panel>;
}
