/* ClimoraWeather — Kluis v1: veilige opslag van de OpenRouter API-key.
 * De key wordt AES-GCM versleuteld met een sleutel afgeleid van een
 * persoonlijke wachtzin (PBKDF2-SHA256, 250k iteraties). De key verlaat
 * de browser alléén als versleutelde bytes in localStorage staan en wordt
 * alléén gebruikt voor de Cyber Guardian. De key staat NÓÓIT in de repo. */
(function () {
  "use strict";

  const VAULT_KEY = "climora_vault_v1";
  const PBKDF2_ITERS = 250000;
  const subtle = (window.crypto && window.crypto.subtle) || null;

  const b64 = {
    enc: buf => btoa(String.fromCharCode(...new Uint8Array(buf))),
    dec: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
  };

  async function deriveKey(passphrase, salt) {
    const base = await subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: PBKDF2_ITERS, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  }

  async function encryptText(passphrase, text) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt);
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text));
    return { salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(ct), at: new Date().toISOString() };
  }

  async function decryptText(passphrase, blob) {
    const salt = b64.dec(blob.salt), iv = b64.dec(blob.iv);
    const key = await deriveKey(passphrase, salt);
    const pt = await subtle.decrypt({ name: "AES-GCM", iv }, key, b64.dec(blob.ct));
    return new TextDecoder().decode(pt);
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(VAULT_KEY)) || null; } catch { return null; }
  }
  function store(blob) {
    try { localStorage.setItem(VAULT_KEY, JSON.stringify(blob)); return true; } catch { return false; }
  }

  /** Zet een API-key in de kluis (versleuteld met de wachtzin). */
  async function setKey(passphrase, apiKey) {
    if (!subtle) throw new Error("WebCrypto onbeschikbaar (https vereist)");
    if (!passphrase || passphrase.length < 8) throw new Error("Wachtzin te kort (min. 8 tekens)");
    if (!/^sk-or-/.test(apiKey || "")) throw new Error("Geen geldige OpenRouter-key (begint met sk-or-)");
    const blob = await encryptText(passphrase, apiKey);
    return store(blob);
  }

  /** Haal de key op (alleen na correcte wachtzin; fout → null). */
  async function getKey(passphrase) {
    const blob = load();
    if (!blob) return null;
    try { return await decryptText(passphrase, blob); } catch { return null; }
  }

  /** Verifieer de wachtzin zonder de key terug te geven. */
  async function verify(passphrase) {
    try { const k = await getKey(passphrase); return !!k && /^sk-or-/.test(k); } catch { return false; }
  }

  function hasKey() { return !!load(); }
  function status() {
    const b = load();
    return b ? { sealed: true, at: b.at } : { sealed: false };
  }

  /** Wis de kluis volledig. */
  function clear() { try { localStorage.removeItem(VAULT_KEY); } catch { /* negeer */ } }

  /** Versleutelde export (voor backup; zonder wachtzin leesbaar niks). */
  function exportSealed() {
    const b = load();
    return b ? JSON.stringify({ climora_vault: b }) : null;
  }

  window.ClimoraVault = { setKey, getKey, verify, hasKey, status, clear, exportSealed };
})();
