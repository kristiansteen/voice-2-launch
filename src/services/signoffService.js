// Client for sign-off and version history (B12): backend /api/v1/signoff.
import { apiRequest } from './roundService.js';

const enc = encodeURIComponent;
const call = (token, path, opts) => apiRequest(token, `/signoff${path}`, opts);

// Owner
export const submitSignoff   = (token, flowId, { approverEmail, note, snapshot, lang }) =>
  call(token, `/flows/${enc(flowId)}`, { method: 'POST', body: { approverEmail, note, snapshot, lang } });
export const listVersions    = (token, flowId) => call(token, `/flows/${enc(flowId)}`);
export const getVersion      = (token, id) => call(token, `/versions/${enc(id)}`);
export const withdrawSignoff = (token, id) => call(token, `/versions/${enc(id)}/withdraw`, { method: 'POST' });
export const remindSignoff   = (token, id) => call(token, `/versions/${enc(id)}/remind`, { method: 'POST' });

// Approver
export const openReview     = (token, reviewToken) => call(token, `/review/${enc(reviewToken)}`);
export const decideSignoff  = (token, reviewToken, { decision, comment }) =>
  call(token, `/review/${enc(reviewToken)}/decide`, { method: 'POST', body: { decision, comment } });
