import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./lib/api";

/**
 * The projects panel. Its job is to exercise the parts of the API a browser is actually required
 * for — the collection envelope, and a 400 whose `details` map onto form fields. Everything else is
 * faster with curl.
 *
 * There is no workspace picker because there is no endpoint to list workspaces: that needs "whose
 * workspaces?", which needs auth (Milestone 3). Until then the id is pasted in and remembered.
 * `npm run seed` prints it.
 */

interface Project {
  id: string;
  key: string;
  name: string;
  archivedAt: string | null;
}

interface ProjectPage {
  data: Project[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const STORAGE_KEY = "backend-practice:workspaceId";
const LIMIT = 5;

export function Projects() {
  const [workspaceId, setWorkspaceId] = useState(
    () => localStorage.getItem(STORAGE_KEY) ?? "",
  );
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ProjectPage | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const [form, setForm] = useState({ key: "", name: "" });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setListError(null);
    try {
      setResult(
        await api<ProjectPage>(
          `/api/v1/workspaces/${workspaceId}/projects?page=${page}&limit=${LIMIT}&sort=key:asc`,
        ),
      );
    } catch (err) {
      setResult(null);
      setListError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : String(err),
      );
    }
  }, [workspaceId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, workspaceId);
  }, [workspaceId]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);

    try {
      await api(`/api/v1/workspaces/${workspaceId}/projects`, {
        method: "POST",
        body: JSON.stringify(form),
      });
      setForm({ key: "", name: "" });
      setPage(1);
      await load();
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      // This is the whole point of `details` being an array of {path, message}: the server says
      // which field is wrong, and the client renders it next to that input rather than dumping one
      // opaque sentence at the top of the form.
      setFieldErrors(
        Object.fromEntries((err.details ?? []).map((d) => [d.path, d.message])),
      );
      setFormError(err.details?.length ? null : `${err.code}: ${err.message}`);
    }
  }

  const pagination = result?.pagination;

  return (
    <section>
      <h2>Projects</h2>

      <label>
        workspace id <small>(printed by `npm run seed`)</small>
        <input
          value={workspaceId}
          onChange={(e) => {
            setPage(1);
            setWorkspaceId(e.target.value.trim());
          }}
          placeholder="paste a workspace uuid"
          size={40}
        />
      </label>

      {listError && <p className="error">{listError}</p>}

      {result && (
        <>
          <ul>
            {result.data.map((project) => (
              <li key={project.id}>
                <strong>{project.key}</strong> {project.name}
                {project.archivedAt && <em> (archived)</em>}
              </li>
            ))}
            {result.data.length === 0 && <li>no projects</li>}
          </ul>

          {pagination && (
            <p>
              <button
                onClick={() => setPage((p) => p - 1)}
                disabled={pagination.page <= 1}
              >
                prev
              </button>{" "}
              page {pagination.page} of {pagination.totalPages} (
              {pagination.total} total){" "}
              <button
                onClick={() => setPage((p) => p + 1)}
                disabled={pagination.page >= pagination.totalPages}
              >
                next
              </button>
            </p>
          )}
        </>
      )}

      <form onSubmit={create}>
        <label>
          key
          <input
            value={form.key}
            onChange={(e) => setForm({ ...form, key: e.target.value })}
            placeholder="API"
          />
          {fieldErrors.key && <span className="error"> {fieldErrors.key}</span>}
        </label>
        <label>
          name
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Platform API"
          />
          {fieldErrors.name && (
            <span className="error"> {fieldErrors.name}</span>
          )}
        </label>
        <button type="submit" disabled={!workspaceId}>
          create
        </button>
        {formError && <p className="error">{formError}</p>}
      </form>
    </section>
  );
}
