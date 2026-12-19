// POS.UPDATE.1 / POS.RELEASE.1 — Caisty Admin: Caisty POS release management.
// Lists releases, adds release metadata (artifact URL + SHA-256 + updater
// signature; no file upload), publishes, moves between stable/beta, revokes.
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Button, Card, DataTable, DataTableRow, PageHeader, SectionHeader, Select, StatusPill, type StatusPillTone } from "../../components/ui";
import {
  EMPTY_POS_RELEASE_FORM,
  createPosRelease,
  fetchPosReleases,
  releaseRowActions,
  updatePosRelease,
  validatePosReleaseForm,
  type AdminPosRelease,
  type AdminPosReleaseList,
  type FormErrors,
  type PosReleaseForm,
} from "../../lib/posReleasesAdmin";

const STATUS_TONE: Record<string, StatusPillTone> = { published: "green", draft: "amber", revoked: "red" };

const ACTION_LABEL = {
  publish: "Publish",
  promote_stable: "Promote to stable",
  move_beta: "Move to beta",
  revoke: "Revoke",
} as const;

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPubDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "2-digit" });
}

export default function PosReleasesPage() {
  const [data, setData] = useState<AdminPosReleaseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<PosReleaseForm>(EMPTY_POS_RELEASE_FORM);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await fetchPosReleases());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load releases");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validatePosReleaseForm(form);
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await createPosRelease(form);
      setNotice(
        res.warnings?.includes("signature_key_unverified")
          ? `Draft ${res.release.version} added. Warning: the Cloud has no pinned updater key, the signature key was not checked.`
          : `Draft ${res.release.version} added.`,
      );
      setForm(EMPTY_POS_RELEASE_FORM);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add release");
    } finally {
      setBusy(false);
    }
  }

  async function act(r: AdminPosRelease, action: keyof typeof ACTION_LABEL) {
    if (action === "revoke" && !window.confirm(`Revoke ${r.version}? Registers will no longer be offered this build. This cannot be undone.`)) return;
    if (action === "promote_stable" && !window.confirm(`Offer ${r.version} to all stable registers and in Caisty Business?`)) return;
    const patch =
      action === "publish" ? { status: "published" as const }
        : action === "promote_stable" ? { channel: "stable" as const }
          : action === "move_beta" ? { channel: "beta" as const }
            : { status: "revoked" as const };
    setBusy(true);
    try {
      await updatePosRelease(r.id, patch);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  // CLOUD.01: shared admin form styling (ds-form-field / ds-input), errors linked to fields.
  const field = (key: keyof PosReleaseForm, label: string, props: Record<string, unknown> = {}) => {
    const errorId = formErrors[key] ? `pos-release-${key}-error` : undefined;
    const wide = key === "notes" || key === "signature" || key === "artifactUrl";
    return (
      <label className={`ds-form-field${wide ? " pos-releases-form__wide" : ""}`}>
        <span>{label}</span>
        {key === "notes" || key === "signature" ? (
          <textarea
            className={`ds-input${key === "signature" ? " pos-releases-mono" : ""}`}
            rows={key === "notes" ? 4 : 3}
            value={form[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            aria-invalid={errorId ? true : undefined}
            aria-describedby={errorId}
            {...props}
          />
        ) : (
          <input
            className="ds-input"
            value={form[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            aria-invalid={errorId ? true : undefined}
            aria-describedby={errorId}
            {...props}
          />
        )}
        {errorId ? <span id={errorId} className="pos-releases-error">{formErrors[key]}</span> : null}
      </label>
    );
  };

  return (
    <div>
      <PageHeader
        title="Caisty POS releases"
        subtitle="Windows installer metadata for Caisty Business downloads and signed register updates. Files are referenced by HTTPS URL; nothing is uploaded here."
      />

      {data?.persistence === "memory" ? (
        <Card className="pos-releases-notice pos-releases-notice--warn">
          <strong>Storage not persistent.</strong> Release metadata is kept in memory until the release table migration is
          applied. Changes made here are lost when Caisty Cloud restarts.
        </Card>
      ) : null}
      {data && !data.updaterKeyId ? (
        <Card className="pos-releases-notice pos-releases-notice--warn">
          <strong>No updater public key configured on Caisty Cloud.</strong> Signatures cannot be checked against the key
          pinned in Caisty POS. Production refuses new releases until POS_UPDATER_PUBKEY is set.
        </Card>
      ) : null}
      {error ? <div className="pos-releases-notice pos-releases-notice--error" role="alert">{error}</div> : null}
      {notice ? <div className="admin-success-banner" role="status">{notice}</div> : null}

      <SectionHeader title="Releases" />
      <DataTable>
        <thead>
          <tr>
            {["Version", "Channel", "Status", "Installer", "Size", "SHA-256", "Key", "Published", ""].map((h) => (
              <th key={h || "actions"}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
        {(data?.releases ?? []).map((r) => (
          <DataTableRow key={r.id}>
            <td>{r.version}</td>
            <td>{r.channel}</td>
            <td><StatusPill tone={STATUS_TONE[r.status] ?? "gray"} label={r.status} /></td>
            <td><a href={r.artifactUrl} target="_blank" rel="noreferrer noopener">{r.fileName}</a></td>
            <td>{formatBytes(r.sizeBytes)}</td>
            <td><code title={r.sha256}>{r.sha256.slice(0, 12)}…</code></td>
            <td><code>{r.signatureKeyId}</code>{data?.updaterKeyId && data.updaterKeyId !== r.signatureKeyId ? " ⚠" : ""}</td>
            <td>{formatPubDate(r.pubDate)}</td>
            <td>
              <div className="pos-releases-actions">
              {releaseRowActions(r).map((a) => (
                <Button key={a} variant={a === "revoke" ? "danger" : "secondary"} disabled={busy} onClick={() => void act(r, a)}>
                  {ACTION_LABEL[a]}
                </Button>
              ))}
              </div>
            </td>
          </DataTableRow>
        ))}
        {data && data.releases.length === 0 ? (
          <tr>
            <td colSpan={9} className="ds-muted" style={{ textAlign: "center", padding: 24 }}>
              No releases yet. Caisty Business shows "no released version available" until a release is published.
            </td>
          </tr>
        ) : null}
        {!data && !error ? (
          <tr>
            <td colSpan={9} className="ds-muted" style={{ textAlign: "center", padding: 24 }}>Loading releases…</td>
          </tr>
        ) : null}
        </tbody>
      </DataTable>

      <SectionHeader title="Add release (draft)" />
      <Card>
        <form className="pos-releases-form" onSubmit={(e) => void submit(e)} noValidate>
          {field("version", "Version (must match the built installer)", { placeholder: "0.4.0" })}
          <label className="ds-form-field">
            <span>Channel</span>
            <Select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as PosReleaseForm["channel"] })}>
              <option value="beta">beta</option>
              <option value="stable">stable</option>
            </Select>
          </label>
          {field("artifactUrl", "Installer URL (HTTPS, …_x64-setup.exe)")}
          {field("sizeBytes", "Size in bytes")}
          {field("sha256", "SHA-256 of the installer")}
          {field("signature", "Updater signature (content of the .sig file)")}
          {field("notes", "Release notes")}
          {field("minimumOs", "Minimum Windows version (optional)")}
          {field("minimumUpdatableVersion", "Oldest version that may self-update (optional)")}
          <div className="pos-releases-form__wide">
            <Button type="submit" variant="primary" disabled={busy}>Add draft</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
