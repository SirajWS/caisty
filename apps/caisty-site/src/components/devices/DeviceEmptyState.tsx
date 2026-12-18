import { Download, HardDrive, Monitor } from "lucide-react";
import type { PosReleaseConfig } from "../../config/posConfig";
import { openDesktopPos } from "./openDesktopPos";

export function DeviceEmptyState({
  headline,
  description,
  ctaLabel,
  downloadLabel,
  release,
  unavailableLabel,
}: {
  headline: string;
  description: string;
  ctaLabel: string;
  downloadLabel: string;
  release: PosReleaseConfig;
  /** CLOUD.01: shown instead of the download link when no official release exists. */
  unavailableLabel: string;
}) {
  return (
    <section className="devices-empty-state dashboard-panel dashboard-panel--wide">
      <div className="devices-empty-icon" aria-hidden>
        <HardDrive size={32} className="dashboard-icon--muted" />
      </div>
      <h2 className="devices-empty-headline">{headline}</h2>
      <p className="devices-empty-desc">{description}</p>
      <div className="devices-empty-actions">
        <button
          type="button"
          className="devices-empty-cta"
          onClick={() => openDesktopPos(release)}
        >
          <Monitor size={16} />
          {ctaLabel}
        </button>
        {release.installer.available ? (
          <a
            className="devices-empty-download"
            href={release.installer.downloadUrl}
            download
          >
            <Download size={16} />
            {downloadLabel}
          </a>
        ) : (
          <span className="devices-empty-download" aria-disabled="true" data-testid="devices-download-unavailable">
            <Download size={16} />
            {unavailableLabel}
          </span>
        )}
      </div>
    </section>
  );
}
