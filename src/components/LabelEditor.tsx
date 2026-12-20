"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  emptyLabel,
  labelName,
  labelPrice,
  labelsJson,
  newLabelEntry,
  parseCopies,
  type Label,
  type LabelDesign,
  type LabelEntry,
  type PriceForm,
} from "@/lib/label";
import { getPassword, shrinkImage, uploadImage } from "@/lib/labelApi";
import { Nav } from "./Nav";
import { useLabelStore } from "./useLabelStore";

type TextKey = "marke" | "modell" | "zusatz" | "preis" | "neupreis";
type Field = { key: TextKey; label: string; placeholder: string; decimal?: boolean };

const NAME_FIELDS: Field[] = [
  { key: "marke", label: "Marke", placeholder: "Metz" },
  { key: "modell", label: "Modell", placeholder: "Blue 32MTB4001Y" },
  { key: "zusatz", label: "Zusatz (optional)", placeholder: "TV 81 cm" },
];
const NEUPREIS: Field = { key: "neupreis", label: "Neupreis", placeholder: "899", decimal: true };
const PREIS: Field = { key: "preis", label: "Preis", placeholder: "499", decimal: true };

const LOGO = { src: "/reist_logo.png", alt: "Radio TV Reist", width: 640, height: 232, priority: true };

function LabelSheet({ label, copy }: { label: Label; copy?: boolean }) {
  const neupreis = label.occasion ? labelPrice(label.neupreis) : "";
  const cls = ["label", label.design === "tv" && "label-tv", copy && "label-copy"].filter(Boolean).join(" ");
  const name = (
    <div className="label-text">
      <div className="label-line">{labelName(label)}</div>
      <div className="label-zusatz">{label.zusatz.trim()}</div>
    </div>
  );
  const info = label.occasion && (
    <div className="label-occasion-box">
      <div className="label-occasion">Occasion</div>
      {neupreis && <div className="label-neupreis">Neupreis {neupreis}</div>}
    </div>
  );
  const price = <div className={`label-price label-price-${label.form}`}>{labelPrice(label.preis)}</div>;

  if (label.design === "tv") {
    return (
      <div className={cls}>
        <div className="tv">
          <div className="tv-screen">
            <Image {...LOGO} className="tv-logo" />
            {name}
          </div>
        </div>
        <div className="tv-stand" />
        <div className="tv-base" />
        <div className={info ? "komoda" : "komoda komoda-solo"}>
          {info}
          {price}
        </div>
        <div className="komoda-plinth" />
      </div>
    );
  }
  return (
    <div className={cls}>
      <Image {...LOGO} className="label-logo" />
      {name}
      <div className="label-price-box">
        {info}
        {price}
      </div>
    </div>
  );
}

/** Shop price label, 150 × 95 mm, printed three per A4 sheet (see `.label` in globals.css). */
export function LabelEditor() {
  const [label, setLabel] = useState<Label>(emptyLabel);
  const [copies, setCopies] = useState("1");
  // id = opened archive entry; snapshot = JSON of what was last saved/opened.
  const [link, setLink] = useState<{ id: string | null; snapshot: string }>(() => ({
    id: null,
    snapshot: JSON.stringify(emptyLabel()),
  }));
  const store = useLabelStore();
  const { entries } = store;
  const [pw, setPw] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ kind: "open" | "delete"; id: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<"angebot" | "verkauft">("angebot");
  const [query, setQuery] = useState("");
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(t);
  }, [saved]);

  const dirty = JSON.stringify(label) !== link.snapshot;
  const n = parseCopies(copies);

  const input = (f: Field) => (
    <label key={f.key}>
      {f.label}
      <input
        className="label-input"
        value={label[f.key]}
        onChange={(e) => setLabel((l) => ({ ...l, [f.key]: e.target.value }))}
        placeholder={f.placeholder}
        inputMode={f.decimal ? "decimal" : undefined}
      />
    </label>
  );

  const open = (e: LabelEntry) => {
    setLabel(e.label);
    setLink({ id: e.id, snapshot: JSON.stringify(e.label) });
  };

  const offered = entries.filter((e) => !e.label.verkauft);
  const sold = entries.filter((e) => e.label.verkauft);
  const q = query.trim().toLowerCase();
  const shown = (tab === "verkauft" ? sold : offered).filter(
    (e) => !q || `${labelName(e.label)} ${e.label.zusatz}`.toLowerCase().includes(q),
  );

  const toggleSold = (e: LabelEntry) => {
const entry = newLabelEntry({ ...e.label, verkauft: !e.label.verkauft }, e.id);
void store.save(entry).then((ok) => {
  if (!ok || e.id !== link.id) return;
  setLabel(entry.label);
  setLink({ id: entry.id, snapshot: JSON.stringify(entry.label) });
});
  };

  const renderEntry = (e: LabelEntry) => {
    const isPending = pending?.id === e.id ? pending.kind : null;
    const l = e.label;
    const neupreis = l.occasion && l.neupreis.trim() ? labelPrice(l.neupreis) : "";
    return (
      <tr key={e.id} className={e.id === link.id ? "is-current" : undefined}>
        <td className="lt-img">
          {l.bild ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={l.bild} alt="" referrerPolicy="no-referrer" loading="lazy" />
          ) : (
            <span className="lt-noimg" title="Bild wird automatisch gesucht">TV</span>
          )}
        </td>
        <td className="lt-name">
          <strong>{labelName(l) || "(ohne Name)"}</strong>
          {l.zusatz.trim() && <span>{l.zusatz.trim()}</span>}
        </td>
        <td className="lt-state">
          <span className={l.occasion ? "lt-pill lt-occ" : "lt-pill"}>{l.occasion ? "Occasion" : "Neu"}</span>
        </td>
        <td className="lt-price">
          <strong>{l.preis.trim() ? labelPrice(l.preis) : "–"}</strong>
          {neupreis && <span>Neupreis {neupreis}</span>}
        </td>
        <td className="lt-date">{new Date(e.savedAt).toLocaleDateString("de-CH")}</td>
        <td className="lt-actions">
          {isPending ? (
            <span className="archive-confirm">
              {isPending === "open" ? "Änderungen verwerfen?" : "Löschen?"}
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setPending(null);
                  if (isPending === "open") return open(e);
                  void store.remove(e.id);
                  if (e.id === link.id) setLink((x) => ({ ...x, id: null }));
                }}
              >
                Ja
              </button>
              <button type="button" className="btn" onClick={() => setPending(null)}>
                Nein
              </button>
            </span>
          ) : (
            <span className="archive-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => (dirty ? setPending({ kind: "open", id: e.id }) : open(e))}
              >
                Öffnen
              </button>
              <button type="button" className="btn" onClick={() => toggleSold(e)}>
                {l.verkauft ? "Wieder anbieten" : "Verkauft"}
              </button>
              <button type="button" className="btn" onClick={() => setPending({ kind: "delete", id: e.id })}>
                Löschen
              </button>
            </span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <>
      <div className="toolbar no-print">
        <Nav />
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Drucken{n > 1 ? ` (${n}×)` : ""}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            const entry = newLabelEntry(label, link.id);
            void store.save(entry).then((ok) => {
              if (!ok) return;
              setLink({ id: entry.id, snapshot: JSON.stringify(entry.label) });
              setSaved(true);
            });
          }}
        >
          {saved ? "Gespeichert ✓" : "Speichern"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setLabel(emptyLabel());
            setLink({ id: null, snapshot: JSON.stringify(emptyLabel()) });
          }}
        >
          Neu
        </button>
      </div>
      <main className="label-page">
        <div className="label-side no-print">
          <form className="label-form" onSubmit={(e) => e.preventDefault()}>
            {NAME_FIELDS.map(input)}
            <div className="label-photo">
              <span>Bild für die Website (optional)</span>
              <div className="label-photo-row">
                {label.bild ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={label.bild} alt="" className="label-photo-preview" referrerPolicy="no-referrer" />
                ) : (
                  <div className="label-photo-preview label-photo-auto">automatisch</div>
                )}
                <div className="label-photo-actions">
                  <input
                    className="label-input"
                    value={label.bild}
                    onChange={(e) => setLabel((l) => ({ ...l, bild: e.target.value.trim() }))}
                    placeholder="Bild-Link (https://…) oder leer lassen"
                    inputMode="url"
                  />
                  <span className="label-photo-buttons">
                    <button
                      type="button"
                      className="btn"
                      disabled={!store.online}
                      title={store.online ? undefined : "Zuerst unten mit dem Passwort verbinden"}
                      onClick={() => photoRef.current?.click()}
                    >
                      Foto hochladen
                    </button>
                    {label.bild && (
                      <button type="button" className="btn" onClick={() => setLabel((l) => ({ ...l, bild: "" }))}>
                        Entfernen
                      </button>
                    )}
                  </span>
                  <input
                    ref={photoRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(ev) => {
                      const f = ev.target.files?.[0];
                      ev.target.value = "";
                      const pwd = getPassword();
                      if (!f || !pwd) return;
                      setPhotoMsg("Foto wird hochgeladen …");
                      shrinkImage(f)
                        .then((data) => uploadImage(pwd, data))
                        .then((url) => {
                          setLabel((l) => ({ ...l, bild: url }));
                          setPhotoMsg("Foto hochgeladen – jetzt Speichern drücken");
                        })
                        .catch(() => setPhotoMsg("Foto konnte nicht hochgeladen werden"));
                    }}
                  />
                  <small>
                    {photoMsg ??
                      (store.online
                        ? "Leer lassen: das Bild des Modells wird automatisch gesucht."
                        : "Leer lassen: das Bild wird automatisch gesucht. Zum Hochladen zuerst verbinden.")}
                  </small>
                </div>
              </div>
            </div>
            <label>
              Zustand
              <select
                className="label-input"
                value={label.occasion ? "occasion" : "neu"}
                onChange={(e) => setLabel((l) => ({ ...l, occasion: e.target.value === "occasion" }))}
              >
                <option value="neu">Neu</option>
                <option value="occasion">Occasion</option>
              </select>
            </label>
            <label>
              Beschreibung für die Website (optional)
              <textarea
                className="label-input label-textarea"
                rows={3}
                value={label.beschreibung}
                onChange={(e) => setLabel((l) => ({ ...l, beschreibung: e.target.value }))}
                placeholder="z. B. Smart TV, 4K, mit Wandhalterung, 2 Jahre Garantie"
              />
            </label>
            <label>
              Link zu mehr Infos (optional)
              <input
                className="label-input"
                value={label.link}
                onChange={(e) => setLabel((l) => ({ ...l, link: e.target.value.trim() }))}
                placeholder="https://… (Herstellerseite)"
                inputMode="url"
              />
            </label>
            <label className="label-check">
              <input
                type="checkbox"
                checked={label.verkauft}
                onChange={(e) => setLabel((l) => ({ ...l, verkauft: e.target.checked }))}
              />
              Verkauft (nicht mehr auf der Website zeigen)
            </label>
            {label.occasion && input(NEUPREIS)}
            {input(PREIS)}
            <label>
              Design
              <select
                className="label-input"
                value={label.design}
                onChange={(e) => setLabel((l) => ({ ...l, design: e.target.value as LabelDesign }))}
              >
                <option value="klassisch">Klassisch</option>
                <option value="tv">Fernseher auf Kommode</option>
              </select>
            </label>
            <label>
              Preis-Form
              <select
                className="label-input"
                value={label.form}
                onChange={(e) => setLabel((l) => ({ ...l, form: e.target.value as PriceForm }))}
              >
                <option value="oval">Oval (rot, weisse Schrift)</option>
                <option value="stern">Stern (rot, weisse Schrift)</option>
                <option value="text">Einfach (rote Schrift)</option>
              </select>
            </label>
            <label>
              Anzahl Etiketten
              <input
                className="label-input"
                type="number"
                min={1}
                max={50}
                value={copies}
                onChange={(e) => setCopies(e.target.value)}
                onBlur={() => setCopies(String(n))}
              />
            </label>
          </form>
        </div>
        <div className="label-wrap">
          {Array.from({ length: n }, (_, i) => (
            <LabelSheet key={i} label={label} copy={i > 0} />
          ))}
        </div>
      </main>
      <section className="label-archive no-print">
        <div className="lt-head">
          <h2>Gespeicherte Etiketten</h2>
          <div className="lt-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "angebot"}
              className={tab === "angebot" ? "is-active" : undefined}
              onClick={() => setTab("angebot")}
            >
              Im Angebot ({offered.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "verkauft"}
              className={tab === "verkauft" ? "is-active" : undefined}
              onClick={() => setTab("verkauft")}
            >
              Verkauft ({sold.length})
            </button>
          </div>
          <input
            className="label-input lt-search"
            type="search"
            placeholder="Suchen (Marke, Modell …)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {tab === "verkauft" && <p className="lt-note">Verkaufte Geräte werden nicht auf reisttv.ch gezeigt.</p>}
        {shown.length === 0 ? (
          <p className="archive-empty">
            {entries.length === 0
              ? "Noch keine Etiketten gespeichert."
              : query
                ? "Nichts gefunden."
                : tab === "verkauft"
                  ? "Noch nichts als verkauft markiert."
                  : "Keine Geräte im Angebot."}
          </p>
        ) : (
          <div className="lt-scroll">
            <table className="label-table">
              <thead>
                <tr>
                  <th className="lt-img">Bild</th>
                  <th>Gerät</th>
                  <th>Zustand</th>
                  <th className="lt-price">Preis</th>
                  <th>Gespeichert</th>
                  <th className="lt-actions" />
                </tr>
              </thead>
              <tbody>{shown.map(renderEntry)}</tbody>
            </table>
          </div>
        )}
        <div className="label-file">
          {store.online ? (
            <>
              <span>Online gespeichert ✓ (für alle Geräte)</span>
              <button type="button" className="btn" onClick={store.logout}>
                Abmelden
              </button>
            </>
          ) : (
            <form
              className="label-login"
              onSubmit={(e) => {
                e.preventDefault();
                if (pw) void store.login(pw).then(() => setPw(""));
              }}
            >
              <span>Nur in diesem Browser gespeichert. Für alle Geräte online speichern:</span>
              <input
                className="label-input"
                type="password"
                placeholder="Passwort"
                autoComplete="current-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Verbinden
              </button>
            </form>
          )}
          <div className="label-backup">
            <button
              type="button"
              className="btn"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([labelsJson(entries)], { type: "application/json" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = "reist-etiketten.json";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              Backup herunterladen
            </button>
            <button type="button" className="btn" onClick={() => importRef.current?.click()}>
              Backup laden
            </button>
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(ev) => {
                const f = ev.target.files?.[0];
                ev.target.value = "";
                if (f) void f.text().then(store.importText);
              }}
            />
          </div>
          {store.message && (
            <span className={store.message.error ? "archive-msg archive-msg-error" : "archive-msg"}>
              {store.message.text}
            </span>
          )}
        </div>
      </section>
    </>
  );
}
