// POS.RELEASE.1 — Caisty Business: installer requirements, integrity check and
// data-preservation note next to the Caisty POS download.
import type { Language, BaseLanguage } from "../../lib/translations/types";
import type { PosReleaseView } from "../../lib/posHub/posReleaseCloud";

export const RELEASE_DOWNLOAD_TRANSLATIONS: Record<BaseLanguage, {
  title: string;
  minimumOs: string;
  defaultMinimumOs: string;
  sha256: string;
  verifyHint: string;
  dataKept: string;
  source: { cloud: string; build: string };
}> = {
  en: {
    title: "Installer details",
    minimumOs: "Requirements",
    defaultMinimumOs: "Windows 10 (version 1809) or later, 64-bit",
    sha256: "SHA-256 checksum",
    verifyHint: "To check the download, run in PowerShell: Get-FileHash <file> -Algorithm SHA256 and compare the value.",
    dataKept: "Installing a newer version over an existing installation keeps the register's activation, local sales and settings.",
    source: { cloud: "Release information from Caisty Cloud", build: "Release information from this Caisty Business build" },
  },
  de: {
    title: "Installationsdetails",
    minimumOs: "Voraussetzungen",
    defaultMinimumOs: "Windows 10 (Version 1809) oder neuer, 64-Bit",
    sha256: "SHA-256-Prüfsumme",
    verifyHint: "Zum Prüfen des Downloads in PowerShell ausführen: Get-FileHash <Datei> -Algorithm SHA256 und den Wert vergleichen.",
    dataKept: "Eine neuere Version über eine bestehende Installation zu installieren, behält Aktivierung, lokale Verkäufe und Einstellungen der Kasse.",
    source: { cloud: "Versionsinformationen aus Caisty Cloud", build: "Versionsinformationen aus diesem Caisty-Business-Build" },
  },
  fr: {
    title: "Détails du programme d'installation",
    minimumOs: "Configuration requise",
    defaultMinimumOs: "Windows 10 (version 1809) ou plus récent, 64 bits",
    sha256: "Somme de contrôle SHA-256",
    verifyHint: "Pour vérifier le téléchargement, exécutez dans PowerShell : Get-FileHash <fichier> -Algorithm SHA256 et comparez la valeur.",
    dataKept: "Installer une version plus récente sur une installation existante conserve l'activation, les ventes locales et les paramètres de la caisse.",
    source: { cloud: "Informations de version de Caisty Cloud", build: "Informations de version de cette version de Caisty Business" },
  },
  ar: {
    title: "تفاصيل برنامج التثبيت",
    minimumOs: "المتطلبات",
    defaultMinimumOs: "Windows 10 (الإصدار 1809) أو أحدث، 64 بت",
    sha256: "المجموع الاختباري SHA-256",
    verifyHint: "للتحقق من الملف، نفّذ في PowerShell الأمر Get-FileHash <file> -Algorithm SHA256 وقارن القيمة.",
    dataKept: "تثبيت إصدار أحدث فوق تثبيت موجود يحافظ على تفعيل نقطة البيع والمبيعات المحلية والإعدادات.",
    source: { cloud: "معلومات الإصدار من Caisty Cloud", build: "معلومات الإصدار من نسخة Caisty Business هذه" },
  },
};

export function PosDownloadDetails({ view, language }: { view: PosReleaseView; language: Language }) {
  const r = RELEASE_DOWNLOAD_TRANSLATIONS[language as BaseLanguage] ?? RELEASE_DOWNLOAD_TRANSLATIONS.en;
  const sha = view.release.installer.sha256;
  return (
    <section id="pos-download-details" className="dashboard-panel dashboard-panel--wide scroll-mt-20">
      <h2 className="dashboard-panel-title">{r.title}</h2>
      <div className="pos-hub-release-meta">
        <div>
          <div className="pos-hub-meta-label">{r.minimumOs}</div>
          <div className="pos-hub-meta-value">{view.minimumOs || r.defaultMinimumOs}</div>
        </div>
        {sha ? (
          <div>
            <div className="pos-hub-meta-label">{r.sha256}</div>
            <div className="pos-hub-meta-value" dir="ltr" style={{ fontFamily: "monospace", wordBreak: "break-all" }}>{sha}</div>
          </div>
        ) : null}
      </div>
      {sha ? <p className="pos-hub-action-desc" dir="auto">{r.verifyHint}</p> : null}
      <p className="pos-hub-action-desc">{r.dataKept}</p>
      <p className="pos-hub-meta-label">{r.source[view.source]}</p>
    </section>
  );
}
