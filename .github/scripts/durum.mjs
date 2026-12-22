// App Store Connect'ten son derlemelerin işlenme durumunu okur (sadece okuma).
// Ortam: KEY_ID, ISSUER_ID, P8 (App Store Connect API anahtarı), PAKET (bundle id), DERLEME (isteğe bağlı: bu numara bitene kadar bekle)
import { createPrivateKey, sign } from 'node:crypto';

const { KEY_ID, ISSUER_ID, P8, PAKET, DERLEME, BEKLE_DK = '0' } = process.env;
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const jeton = () => {
  const s = Math.floor(Date.now() / 1000), govde = `${b64({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' })}.${b64({ iss: ISSUER_ID, iat: s, exp: s + 600, aud: 'appstoreconnect-v1' })}`;
  return `${govde}.${sign('sha256', Buffer.from(govde), { key: createPrivateKey(P8), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
};
const al = async yol => {
  const r = await fetch(`https://api.appstoreconnect.apple.com/v1/${yol}`, { headers: { Authorization: `Bearer ${jeton()}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { hata: `${r.status} ${(j.errors || []).map(e => `${e.code}: ${e.detail || e.title}`).join(' | ')}` };
  return j;
};

const uyg = await al(`apps?filter[bundleId]=${PAKET}&fields[apps]=name,bundleId&limit=5`);
if (uyg.hata) { console.log('Uygulama okunamadı:', uyg.hata); process.exit(1); }
if (!uyg.data.length) { console.log(`Bu hesapta ${PAKET} kimlikli uygulama yok`); process.exit(1); }
const id = uyg.data.find(a => a.attributes.bundleId === PAKET)?.id ?? uyg.data[0].id;

const yuklemeler = async () => {
  const j = await al(`apps/${id}/buildUploads?limit=10&sort=-uploadedDate`);
  if (j.hata) { console.log('Yükleme listesi okunamadı:', j.hata); return []; }
  return j.data.map(({ attributes: a }) => ({ no: a.cfBundleVersion, surum: a.cfBundleShortVersionString, tarih: a.uploadedDate, durum: a.state?.state, hata: a.state?.errors || [], uyari: a.state?.warnings || [], bilgi: a.state?.infos || [] }));
};
const derlemeler = async () => {
  const j = await al(`builds?filter[app]=${id}&limit=10&sort=-uploadedDate&include=buildBetaDetail&fields[builds]=version,uploadedDate,processingState,expired,usesNonExemptEncryption,buildBetaDetail&fields[buildBetaDetails]=internalBuildState,externalBuildState`);
  if (j.hata) { console.log('Derleme listesi okunamadı:', j.hata); return []; }
  return j.data.map(b => ({ no: b.attributes.version, tarih: b.attributes.uploadedDate, durum: b.attributes.processingState, sifreleme: b.attributes.usesNonExemptEncryption, test: j.included?.find(i => i.id === b.relationships?.buildBetaDetail?.data?.id)?.attributes }));
};

// VALID olduktan sonra test grubuna açılması bir iki dakika daha sürer (READY_FOR_BETA_TESTING -> IN_BETA_TESTING); telefonda ancak o zaman görünür
const testte = b => b.test?.internalBuildState === 'IN_BETA_TESTING';
const son = Date.now() + Number(BEKLE_DK) * 60000;
for (;;) {
  const y = await yuklemeler(), d = await derlemeler();
  const bitti = !DERLEME || d.some(b => b.no === DERLEME && b.durum !== 'PROCESSING' && (b.durum !== 'VALID' || testte(b))) || y.some(u => u.no === DERLEME && u.durum === 'FAILED');
  if (bitti || Date.now() > son) {
    console.log('--- Yüklemeler (Apple\'a giden paketler)'); y.forEach(u => { console.log(`${u.surum} (${u.no})  ${u.durum}  ${u.tarih}`); for (const k of ['hata', 'uyari', 'bilgi']) u[k].forEach(e => console.log(`   ${k}: ${e.code || ''} ${e.description || JSON.stringify(e)}`)); });
    console.log('--- Derlemeler (TestFlight\'ta görünenler)'); d.forEach(b => console.log(`(${b.no})  ${b.durum}  ${b.tarih}  iç test: ${b.test?.internalBuildState}  dış test: ${b.test?.externalBuildState}`));
    if (DERLEME && !d.some(b => b.no === DERLEME && b.durum === 'VALID' && testte(b))) { console.log(`Build ${DERLEME} hazır değil`); process.exit(1); }
    break;
  }
  await new Promise(r => setTimeout(r, 30000));
}
