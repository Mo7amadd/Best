'use strict';
// Entry of the Android core bundle (globalThis.BestCore). Everything here is shared with the
// Windows app except android-xray.js.

const links = require('../../../src/core/links');
const subscription = require('../../../src/core/subscription');
const preresolve = require('../../../src/core/preresolve');
const settings = require('../../../src/core/settings');
const util = require('../../../src/core/util');
const routing = require('../../../src/core/routing');
const xray = require('../../../src/core/xray-config');
const ovpn = require('../../../src/core/ovpn');
const android = require('./android-xray');

module.exports = {
  links: {
    parseLink: links.parseLink,
    normalizeServer(input) {
      if (util.isWindowsVpn(input || {})) throw new Error('unsupported protocol'); // from a backup made on Windows
      return links.normalizeServer(input);
    },
    toLink: links.toLink,
    serverKey: links.serverKey,
    sameConnection: links.sameConnection,
    transportLabel: links.transportLabel,
    PROTOCOLS: links.PROTOCOLS,
  },
  subscription: {
    parseContent: subscription.parseContent,
    parseUserInfo: subscription.parseUserInfo,
    splitInfoNodes: subscription.splitInfoNodes,
    updateOutcome: subscription.updateOutcome,
  },
  preresolve: { PRE_RESOLVERS: preresolve.PRE_RESOLVERS, preResolveServers: preresolve.preResolveServers },
  settings: {
    DEFAULT_SETTINGS: settings.DEFAULT_SETTINGS,
    DEFAULT_ROUTING: settings.DEFAULT_ROUTING,
    sanitizeSettings: settings.sanitizeSettings,
    sanitizeRouting: settings.sanitizeRouting,
  },
  routing: { sanitizeRule: routing.sanitizeRule, effectiveRouting: routing.effectiveRouting, importRules: routing.importRules },
  util: { cleanText: util.cleanText, randomId: util.randomId },
  xray: { needsSingBox: xray.needsSingBox, isUnencrypted: xray.isUnencrypted, isInsecure: xray.isInsecure, needsLoopback: xray.needsLoopback },
  ovpn: { looksLikeOvpn: ovpn.looksLikeOvpn, parseOvpn: ovpn.parseOvpn, missingLogin: ovpn.missingLogin, keyIsLocked: ovpn.keyIsLocked },
  android: {
    buildConfig: android.buildAndroidConfig,
    buildDelayConfig: android.buildDelayConfig,
    buildSession: android.buildAndroidSession,
    buildTestConfig: android.buildTestConfig,
    serverNames: android.serverNamesOf,
    plainTcp: android.plainTcp,
    needsSingBox: android.needsSingBox,
  },
};
