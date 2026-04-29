"use strict";
/**
 * Flag Callbacks - Main Index
 *
 * Combines all flag-related callback handlers into a single composer.
 * Split from original 1129-line file for better maintainability.
 *
 * Structure:
 * - viewActions.ts: View and dismiss flag handlers
 * - warnActions.ts: Warning-related handlers
 * - banActions.ts: Ban-related handlers
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.flagCallbacks = void 0;
const grammy_1 = require("grammy");
const viewActions_1 = require("./viewActions");
const warnActions_1 = require("./warnActions");
const banActions_1 = require("./banActions");
exports.flagCallbacks = new grammy_1.Composer();
// Combine all flag-related handlers
exports.flagCallbacks.use(viewActions_1.flagViewActions);
exports.flagCallbacks.use(warnActions_1.flagWarnActions);
exports.flagCallbacks.use(banActions_1.flagBanActions);
