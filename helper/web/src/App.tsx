import {
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type DirectoryListing,
  describeLoadError,
  describeUploadError,
  fetchDirectory,
  uploadFiles,
} from './api.ts';
import { encodeDirectorySegments, formatSize } from './utils.ts';

type ViewState =
  | { status: 'loading' }
  | { status: 'ready'; listing: DirectoryListing }
  | { status: 'error'; message: string };

interface Feedback {
  kind: 'info' | 'success' | 'error';
  message: string;
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function App() {
  const [state, setState] = useState<ViewState>({ status: 'loading' });
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);
  const currentPathRef = useRef<string | null>(null);

  const loadDirectory = useCallback(async (targetPath: string) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setState({ status: 'loading' });

    try {
      const listing = await fetchDirectory(targetPath);
      if (requestId !== requestIdRef.current) {
        return;
      }
      currentPathRef.current = listing.path;
      setState({ status: 'ready', listing });
      if (window.location.pathname !== listing.path) {
        window.history.replaceState(
          null,
          '',
          `${listing.path}${window.location.search}${window.location.hash}`,
        );
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      currentPathRef.current = null;
      setState({ status: 'error', message: describeLoadError(error) });
    }
  }, []);

  useEffect(() => {
    void loadDirectory(window.location.pathname || '/');
    const handlePopState = () => {
      setFeedback(null);
      setSelectedFiles([]);
      void loadDirectory(window.location.pathname || '/');
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [loadDirectory]);

  const navigateDirectory = (event: MouseEvent<HTMLAnchorElement>, targetPath: string) => {
    if (!isPlainLeftClick(event)) {
      return;
    }
    event.preventDefault();
    setFeedback(null);
    setSelectedFiles([]);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = '';
    }
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    void loadDirectory(targetPath);
    window.scrollTo({ top: 0 });
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSelectedFiles(Array.from(event.currentTarget.files ?? []));
    setFeedback(null);
  };

  const handleUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state.status !== 'ready' || isUploading || selectedFiles.length === 0) {
      return;
    }

    const uploadDirectory = state.listing.path;
    const files = selectedFiles;
    setIsUploading(true);
    setFeedback({
      kind: 'info',
      message: `Uploading ${
        files.length === 1 ? (files[0]?.name ?? 'file') : `${files.length} files`
      }…`,
    });

    try {
      const result = await uploadFiles(uploadDirectory, files);
      if (currentPathRef.current !== uploadDirectory) {
        return;
      }

      setSelectedFiles([]);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = '';
      }
      const savedNames = result.saved;
      const originalNames = new Set(files.map((file) => file.name));
      const renamedNames = savedNames.filter((name) => !originalNames.has(name));
      const summary =
        savedNames.length === 0
          ? 'Upload completed. No files were saved.'
          : `Uploaded ${savedNames.length} ${
              savedNames.length === 1 ? 'file' : 'files'
            }: ${savedNames.join(', ')}.`;
      const renamedNote =
        renamedNames.length === 0
          ? ''
          : ` Existing names were kept; renamed to avoid conflicts: ${renamedNames.join(', ')}.`;
      const successMessage = `${summary}${renamedNote}`;
      setFeedback({ kind: 'success', message: successMessage });

      try {
        const updatedListing = await fetchDirectory(uploadDirectory);
        if (currentPathRef.current === uploadDirectory) {
          setState({ status: 'ready', listing: updatedListing });
        }
      } catch {
        if (currentPathRef.current === uploadDirectory) {
          setFeedback({
            kind: 'error',
            message: `${successMessage} The listing could not be refreshed; reload the page to see the new files.`,
          });
        }
      }
    } catch (error) {
      if (currentPathRef.current === uploadDirectory) {
        setFeedback({ kind: 'error', message: describeUploadError(error) });
      }
    } finally {
      setIsUploading(false);
    }
  };

  const readyListing = state.status === 'ready' ? state.listing : null;
  const segments = readyListing?.segments ?? [];
  const parentPath = segments.length === 0 ? null : encodeDirectorySegments(segments.slice(0, -1));
  const entryCount = readyListing?.entries.length ?? 0;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="app-title-group">
            <h1 className="title-2">Quick File Server</h1>
            <p className="dimmed caption">Browse, download, and upload shared files</p>
          </div>
          {readyListing !== null && (
            <span className="dimmed caption app-entry-count" aria-live="polite">
              {entryCount} {entryCount === 1 ? 'item' : 'items'}
            </span>
          )}
        </div>
      </header>

      <main className="app-main">
        {state.status === 'loading' && (
          <section className="card loading-card" aria-live="polite">
            <p className="body">Loading folder…</p>
          </section>
        )}

        {state.status === 'error' && (
          <section className="card error-card" role="alert">
            <h2 className="title-3">Could not open this folder</h2>
            <p className="error body">{state.message}</p>
            <a className="adw-button" href="/" onClick={(event) => navigateDirectory(event, '/')}>
              Go to shared root
            </a>
          </section>
        )}

        {readyListing !== null && (
          <>
            <nav aria-label="Breadcrumb" className="navigation-area">
              <ol className="breadcrumbs">
                <li>
                  {segments.length === 0 ? (
                    <span aria-current="page">Shared</span>
                  ) : (
                    <a href="/" onClick={(event) => navigateDirectory(event, '/')}>
                      Shared
                    </a>
                  )}
                </li>
                {segments.map((segment, index) => {
                  const segmentPath = encodeDirectorySegments(segments.slice(0, index + 1));
                  const isCurrent = index === segments.length - 1;
                  return (
                    <li key={segmentPath}>
                      {isCurrent ? (
                        <span aria-current="page">{segment}</span>
                      ) : (
                        <a
                          href={segmentPath}
                          onClick={(event) => navigateDirectory(event, segmentPath)}
                        >
                          {segment}
                        </a>
                      )}
                    </li>
                  );
                })}
              </ol>
              {parentPath !== null && (
                <p className="parent-navigation">
                  <a
                    className="adw-button parent-button"
                    href={parentPath}
                    onClick={(event) => navigateDirectory(event, parentPath)}
                  >
                    <span aria-hidden="true">↑</span>
                    <span>Parent directory</span>
                  </a>
                </p>
              )}
            </nav>

            {readyListing.entries.length === 0 ? (
              <section className="card empty-state" aria-label="Empty directory">
                <adw-status-page
                  icon="folder"
                  title="This directory is empty"
                  description="Upload files below to add them to this folder."
                />
              </section>
            ) : (
              <ul className="entries card" aria-label="Directory contents">
                {readyListing.entries.map((entry) => (
                  <li key={`${entry.kind}:${entry.name}`} className="entry">
                    {entry.kind === 'directory' ? (
                      <a
                        className="entry-link entry-directory"
                        href={entry.path}
                        onClick={(event) => navigateDirectory(event, entry.path)}
                      >
                        <span className="entry-icon" aria-hidden="true">
                          <gtk-image icon-name="folder" size="20" />
                        </span>
                        <span className="entry-name">{entry.name}/</span>
                      </a>
                    ) : (
                      <a className="entry-link entry-file" href={entry.path} download={entry.name}>
                        <span className="entry-icon" aria-hidden="true">
                          <gtk-image icon-name="document-open" size="20" />
                        </span>
                        <span className="entry-name">{entry.name}</span>
                        <span className="entry-size dimmed numeric">{formatSize(entry.size)}</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <section className="card upload" aria-labelledby="upload-heading">
              <h2 id="upload-heading" className="title-4">
                Upload files
              </h2>
              {feedback !== null && (
                <p
                  className={`feedback ${feedback.kind}`}
                  role={feedback.kind === 'error' ? 'alert' : 'status'}
                >
                  {feedback.message}
                </p>
              )}
              <form className="upload-form" onSubmit={handleUpload}>
                <label className="heading upload-label" htmlFor="upload-files">
                  Choose files
                </label>
                <input
                  ref={fileInputRef}
                  id="upload-files"
                  className="file-input"
                  type="file"
                  name="files"
                  multiple
                  required
                  onChange={handleFileChange}
                  disabled={isUploading}
                />
                <p className="caption dimmed upload-selection" aria-live="polite">
                  {selectedFiles.length === 0
                    ? 'No files selected.'
                    : `${selectedFiles.length} ${
                        selectedFiles.length === 1 ? 'file' : 'files'
                      } selected.`}
                </p>
                <button
                  type="submit"
                  className="adw-button suggested-action upload-button"
                  disabled={isUploading || selectedFiles.length === 0}
                >
                  {isUploading ? 'Uploading…' : 'Upload'}
                </button>
              </form>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
