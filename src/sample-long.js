// A long invented agreement (about 4,300 words): the sample lease plus a made-up bundle of
// subscription terms. Long enough that the on-device model has to read it in sections.
import { SAMPLE_LEASE } from './sample.js';

export function buildLongSample() {
  const lease = SAMPLE_LEASE;
  const products = [
    ['Brightwell Cloud Storage', 'storage plan', '$11.99', '30', 'forty-five (45)'],
    ['Brightwell Photo Prints', 'print subscription', '$7.50', '14', 'thirty (30)'],
    ['Brightwell Family Sharing', 'family plan', '$17.00', '21', 'sixty (60)'],
    ['Brightwell Device Protection', 'protection plan', '$9.25', '10', 'ninety (90)'],
    ['Brightwell Music Locker', 'music add-on', '$5.99', '7', 'thirty (30)'],
    ['Brightwell Business Workspace', 'workspace licence', '$24.00', '28', 'sixty (60)'],
    ['Brightwell Backup Vault', 'backup plan', '$13.40', '15', 'forty-five (45)'],
  ];
  let n = 9;
  const parts = [lease.replace('RESIDENTIAL LEASE AGREEMENT', 'MASTER SERVICES AND RESIDENCY AGREEMENT\n\nPART A: RESIDENTIAL LEASE')];
  parts.push('PART B: BRIGHTWELL DIGITAL SERVICES TERMS');
  const more = [['Notes', 'notes plan', '$3.99', '9', 'thirty (30)'], ['Mail', 'mailbox plan', '$6.75', '12', 'sixty (60)'], ['Video Calls', 'meeting plan', '$14.50', '20', 'forty-five (45)'], ['Password Keeper', 'security plan', '$4.25', '5', 'ninety (90)'], ['Smart Home', 'home plan', '$8.80', '25', 'thirty (30)'], ['Kids Space', 'junior plan', '$2.99', '18', 'sixty (60)']];
  for (const [n2, plan, price, days, notice] of more) products.push(['Brightwell ' + n2, plan, price, days, notice]);
  for (const [name, plan, price, days, notice] of products) {
    parts.push(`${n++}. ${name.toUpperCase()}: SUBSCRIPTION
Your ${plan} for ${name} costs ${price} per month and is billed in advance to the payment method on file. The ${plan} renews automatically every month until you cancel, and we may raise the price on ${days} days' notice by email; if you keep using ${name} after the notice period, you accept the new price. Fees already paid are not refundable, including for partly used months. If a payment fails we may retry the charge up to four times and add a $6 processing fee for each failed attempt.`);
    parts.push(`${n++}. ${name.toUpperCase()}: CANCELLATION AND CONTENT
You may cancel your ${plan} only through the account page, at least ${days} days before the next billing date; cancellation requests sent by email or chat are not accepted. After cancellation we keep your files for ${notice} days and then delete them permanently, and we are not responsible for content lost after that period. We may suspend ${name} without notice if we believe you have broken these terms, and no refund is due for a suspended period.`);
    parts.push(`${n++}. ${name.toUpperCase()}: DATA AND LICENCE
To operate ${name} we collect your files' metadata, device identifiers, approximate location and usage history. We may share this information with advertising partners and analytics providers, and we may use your content in anonymised form to train and improve our systems. You grant us a worldwide, royalty-free licence to host, copy and adapt your content for these purposes, which continues for ${notice} days after you close your account. Any claim about ${name} must be brought in individual arbitration within one year, and you waive the right to join a class action.`);
  }
  parts.push(`${n++}. CHANGES TO THIS AGREEMENT
We may change any part of this agreement at any time by posting the new version on our website. Changes take effect seven (7) days after posting, and your continued use of any service counts as acceptance. If you do not agree, your only remedy is to cancel under the cancellation terms for each service.`);
  parts.push(`${n++}. LIMITATION OF LIABILITY
To the fullest extent permitted by law, our total liability for any claim is limited to the fees you paid for the affected service in the three (3) months before the claim arose. We are not liable for lost data, lost profits or indirect losses, even where we were told they were possible.`);
  return parts.join('\n\n');
}
