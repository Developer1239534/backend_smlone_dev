/**
 * Pure helpers for Real Stage portal registrations.
 * No DB / HTTP side effects here so the contract can be tested in isolation.
 */

const REGISTRATION_FORM_KEYS = [
  // Step 2 - Trainee info
  'namaLengkap', 'cabang', 'level', 'email', 'tanggalRealStage', 'sesi',
  // Step 3 - Coaching clinic
  'isCoachingExempt', 'lokasiCoaching', 'tanggalCoaching', 'waktuCoaching',
  // Step 4 - Parent verification
  'namaOrangTua', 'whatsappOrangTua', 'emailOrangTua', 'konfirmasiLifeProject',
  // Step 5 - Requirements
  'kodeVoucher', 'kodeApprovalTrainer', 'tableCompletionDiary', 'judulPidato',
  // Step 6 - Supporting media
  'propsMeja', 'mediaType', 'presentationUrl', 'presentationFile',
  // Step 7 - Social media
  'instagramMama', 'instagramPapa', 'instagramAnak',
  // Legacy
  'agreedTerms',
];

const FILE_META_KEYS = ['name', 'size', 'type', 'lastModified'];
const MAX_STRING_LENGTH = 2000;

function asString(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, MAX_STRING_LENGTH);
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function nonBlank(...values) {
  for (const value of values) {
    if (typeof value === 'string') {
      if (value.trim() !== '') return value;
      continue;
    }
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function sanitizeValue(value) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, MAX_STRING_LENGTH);
  if (typeof value === 'object' && !Array.isArray(value)) {
    // Upload previews carry blobs/data URLs. Keep metadata only, never binary.
    const meta = {};
    for (const key of FILE_META_KEYS) {
      if (value[key] !== undefined && value[key] !== null) {
        meta[key] = typeof value[key] === 'string'
          ? value[key].slice(0, MAX_STRING_LENGTH)
          : value[key];
      }
    }
    return Object.keys(meta).length > 0 ? meta : undefined;
  }
  return undefined;
}

function sanitizeDetails(details) {
  const safe = {};
  for (const key of REGISTRATION_FORM_KEYS) {
    const value = sanitizeValue(details[key]);
    if (value !== undefined) safe[key] = value;
  }
  return safe;
}

function validDateOrNow(value, nowIso) {
  const text = asString(value);
  if (!text) return nowIso;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? nowIso : parsed.toISOString();
}

function normalizeRegistration(body = {}, now = new Date()) {
  const nowIso = now.toISOString();
  const registrationId = asString(firstDefined(
    body.registrationId, body.registration_id, body.registrationID
  ));
  if (!registrationId || !/^RS-[A-Za-z0-9-]{3,60}$/.test(registrationId)) {
    throw new Error('registrationId wajib diisi dengan format RS-xxxx (minimal 3 karakter setelah RS-).');
  }

  const traineeName = asString(firstDefined(
    body.traineeName, body.trainee_name, body.namaLengkap, body.details?.namaLengkap, body.name
  ));
  if (!traineeName) throw new Error('traineeName wajib diisi.');

  if (!body.details || typeof body.details !== 'object' || Array.isArray(body.details)) {
    throw new Error('details harus berupa objek isian form Real Stage.');
  }

  const details = sanitizeDetails(body.details);
  const idTrainee = asString(firstDefined(
    body.idTrainee, body.id_trainee, body.ID, body.details?.id
  ));

  return {
    registrationId,
    traineeName,
    idTrainee,
    branch: asString(firstDefined(body.branch, body.cabang, details.cabang)),
    level: asString(firstDefined(body.level, details.level)),
    scheduleDate: asString(firstDefined(
      body.scheduleDate, body.date, body.tanggalRealStage, details.tanggalRealStage
    )),
    session: asString(firstDefined(body.session, body.sesi, details.sesi)),
    status: asString(firstDefined(body.status, 'Menunggu Verifikasi')) || 'Menunggu Verifikasi',
    submittedAt: validDateOrNow(firstDefined(body.submittedAt, body.submitted_at), nowIso),
    details,
  };
}

function parseStoredDetails(row = {}) {
  if (row.details && typeof row.details === 'object' && !Array.isArray(row.details)) {
    return sanitizeDetails(row.details);
  }
  try {
    const parsed = JSON.parse(row.payload || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch (_) {
    return { name: '' };
  }
  return {};
}

function formatRegistrationRow(row = {}) {
  const details = parseStoredDetails(row);

  return {
    registrationId: asString(row.registration_id ?? row.registrationId),
    traineeName: asString(row.trainee_name ?? row.traineeName),
    idTrainee: asString(row.id_trainee ?? row.idTrainee),
    branch: asString(row.branch),
    level: asString(row.level),
    scheduleDate: asString(row.schedule_date ?? row.scheduleDate),
    session: asString(row.session),
    status: asString(row.status),
    submittedAt: asString(row.submitted_at ?? row.submittedAt),
    details,
  };
}

/**
 * Merge an admin edit patch into an existing registration without blanking
 * fields the admin did not touch. Unknown form keys and binary previews are
 * dropped by sanitizeValue before normalizeRegistration validates the result.
 */
function mergeRegistrationUpdate(existing = {}, patch = {}, now = new Date()) {
  const current = formatRegistrationRow(existing);
  const incoming = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const details = { ...current.details };
  const patchDetails = incoming.details && typeof incoming.details === 'object' && !Array.isArray(incoming.details)
    ? incoming.details
    : {};

  for (const key of REGISTRATION_FORM_KEYS) {
    if (!(key in patchDetails)) continue;
    const value = sanitizeValue(patchDetails[key]);
    if (value === undefined || value === '') continue;
    details[key] = value;
  }

  return normalizeRegistration({
    registrationId: nonBlank(current.registrationId, incoming.registrationId),
    traineeName: nonBlank(incoming.traineeName, incoming.trainee_name, current.traineeName),
    idTrainee: nonBlank(incoming.idTrainee, incoming.id_trainee, current.idTrainee),
    branch: nonBlank(incoming.branch, incoming.cabang, current.branch),
    level: nonBlank(incoming.level, current.level),
    scheduleDate: nonBlank(incoming.scheduleDate, incoming.date, current.scheduleDate),
    session: nonBlank(incoming.session, incoming.sesi, current.session),
    status: nonBlank(incoming.status, current.status),
    submittedAt: nonBlank(incoming.submittedAt, incoming.submitted_at, current.submittedAt),
    details,
  }, now);
}

module.exports = {
  REGISTRATION_FORM_KEYS,
  normalizeRegistration,
  formatRegistrationRow,
  mergeRegistrationUpdate,
  sanitizeDetails,
};
