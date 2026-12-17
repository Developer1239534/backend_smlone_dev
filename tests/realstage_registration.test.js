const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeRegistration,
  formatRegistrationRow,
  mergeRegistrationUpdate,
  REGISTRATION_FORM_KEYS,
} = require('../src/portal/voucher_real_stage/realStageRegistration');

const baseBody = () => ({
  registrationId: 'RS-24012027',
  traineeName: 'Account Preview',
  idTrainee: '9999',
  branch: 'Cemara Asri',
  level: 'Private',
  scheduleDate: '24 Januari 2027',
  session: 'Pagi',
  status: 'Terkonfirmasi',
  submittedAt: '2026-12-17T04:00:00.000Z',
  details: {
    namaLengkap: 'Account Preview',
    cabang: 'Cemara Asri',
    level: 'Private',
    email: 'preview@example.com',
    tanggalRealStage: '24 Januari 2027',
    sesi: 'Pagi',
    namaOrangTua: 'Orang Tua Preview',
    whatsappOrangTua: '081234567890',
    emailOrangTua: 'ortu@example.com',
    kodeVoucher: 'VOU-PREVIEW-9999',
    judulPidato: 'Judul preview',
    tableCompletionDiary: { name: 'diary.jpg', size: 120, type: 'image/jpeg' },
    presentationFile: { name: 'slide.pdf', size: 300, type: 'application/pdf', blob: 'SECRET_BLOB' },
    injectedField: 'must-be-dropped',
  },
});

test('normalizeRegistration maps portal payload and keeps only known form fields', () => {
  const result = normalizeRegistration(baseBody());
  assert.equal(result.registrationId, 'RS-24012027');
  assert.equal(result.traineeName, 'Account Preview');
  assert.equal(result.idTrainee, '9999');
  assert.equal(result.branch, 'Cemara Asri');
  assert.equal(result.level, 'Private');
  assert.equal(result.scheduleDate, '24 Januari 2027');
  assert.equal(result.session, 'Pagi');
  assert.equal(result.status, 'Terkonfirmasi');
  assert.equal(result.details.namaLengkap, 'Account Preview');
  assert.equal(result.details.tableCompletionDiary.name, 'diary.jpg');
  assert.equal(result.details.presentationFile.name, 'slide.pdf');
  assert.equal(result.details.presentationFile.blob, undefined);
  assert.equal(result.details.injectedField, undefined);
  assert.ok(REGISTRATION_FORM_KEYS.includes('whatsappOrangTua'));
});

test('normalizeRegistration accepts snake_case aliases', () => {
  const body = baseBody();
  delete body.registrationId;
  delete body.traineeName;
  delete body.idTrainee;
  delete body.scheduleDate;
  Object.assign(body, {
    registration_id: 'RS-ALIAS-01',
    trainee_name: 'Nama Alias',
    id_trainee: '123',
    date: '25 Januari 2027',
  });
  const result = normalizeRegistration(body);
  assert.equal(result.registrationId, 'RS-ALIAS-01');
  assert.equal(result.traineeName, 'Nama Alias');
  assert.equal(result.idTrainee, '123');
  assert.equal(result.scheduleDate, '25 Januari 2027');
});

test('normalizeRegistration rejects incomplete payload', () => {
  assert.throws(() => normalizeRegistration({ ...baseBody(), registrationId: '' }), /registrationId/i);
  assert.throws(() => normalizeRegistration({ ...baseBody(), traineeName: '   ' }), /traineeName/i);
  assert.throws(() => normalizeRegistration({ ...baseBody(), details: null }), /details/i);
});

test('formatRegistrationRow parses stored JSON payload safely', () => {
  const row = {
    registration_id: 'RS-24012027',
    trainee_name: 'Account Preview',
    id_trainee: '9999',
    branch: 'Cemara Asri',
    level: 'Private',
    schedule_date: '24 Januari 2027',
    session: 'Pagi',
    status: 'Terkonfirmasi',
    submitted_at: '2026-12-17 04:00:00',
    payload: JSON.stringify({ namaLengkap: 'Account Preview' }),
  };
  const formatted = formatRegistrationRow(row);
  assert.equal(formatted.registrationId, 'RS-24012027');
  assert.equal(formatted.details.namaLengkap, 'Account Preview');
  assert.equal(formatRegistrationRow({ ...row, payload: 'not-json' }).details.name, '');
});

test('mergeRegistrationUpdate keeps existing values when patch fields are blank', () => {
  const existing = normalizeRegistration(baseBody());
  const merged = mergeRegistrationUpdate(existing, {
    traineeName: '   ',
    branch: '',
    status: 'Selesai',
    details: { judulPidato: 'Judul baru', injectedField: 'drop-me' },
  });
  assert.equal(merged.registrationId, 'RS-24012027');
  assert.equal(merged.traineeName, 'Account Preview');
  assert.equal(merged.branch, 'Cemara Asri');
  assert.equal(merged.status, 'Selesai');
  assert.equal(merged.submittedAt, existing.submittedAt);
  assert.equal(merged.details.judulPidato, 'Judul baru');
  assert.equal(merged.details.email, 'preview@example.com');
  assert.equal(merged.details.injectedField, undefined);
});

test('mergeRegistrationUpdate sanitizes edited file metadata', () => {
  const existing = normalizeRegistration(baseBody());
  const merged = mergeRegistrationUpdate(existing, {
    details: {
      presentationFile: {
        name: 'slide-baru.pdf',
        size: 999,
        type: 'application/pdf',
        blob: 'SECRET_BLOB',
      },
    },
  });
  assert.equal(merged.details.presentationFile.name, 'slide-baru.pdf');
  assert.equal(merged.details.presentationFile.size, 999);
  assert.equal(merged.details.presentationFile.blob, undefined);
});
