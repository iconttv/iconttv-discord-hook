import assert from 'node:assert/strict';
import type { RecapServices } from '../../../src/recap/web';

const unexpected = async () => assert.fail('Unexpected recap storage access.');

export const noStorage: RecapServices = {
  readGuildRecap: unexpected,
  readPrivateMemberRecap: unexpected,
  publishGuildRecap: unexpected,
  publishRecapCard: unexpected,
  getRecapShareMeta: unexpected,
  getRecapShareImage: unexpected,
  getGuildRecapShareMeta: unexpected,
  getGuildRecapShareImage: unexpected,
};
