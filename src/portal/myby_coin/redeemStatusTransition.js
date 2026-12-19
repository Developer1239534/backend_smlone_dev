/**
 * Rencana efek samping saat admin mengubah status klaim hadiah.
 * rejected  = koin sudah dikembalikan + stok dikembalikan.
 * selain itu = koin terpotong + stok terpakai.
 * Maka pindah masuk/keluar 'rejected' harus refund/charge sekali saja.
 */
const ALLOWED_REDEEM_STATUS = ['pending', 'approved', 'rejected', 'completed'];

function planRedeemTransition(prev, next) {
  const from = String(prev || 'pending').toLowerCase();
  const to = next ? String(next).toLowerCase() : null;

  let coinAction = 'none';
  if (to && to !== from) {
    if (to === 'rejected') coinAction = 'refund';
    else if (from === 'rejected') coinAction = 'charge';
  }

  let scan = 'keep';
  if (to && to !== from) {
    if (to === 'completed') scan = 'set';
    else if (from === 'completed') scan = 'clear';
  }
  return { coinAction, scan };
}

module.exports = { planRedeemTransition, ALLOWED_REDEEM_STATUS };
