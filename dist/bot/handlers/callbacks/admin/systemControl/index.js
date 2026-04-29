"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.systemControlCallbacks = void 0;
/**
 * System Control Callbacks - Main Index
 *
 * Combines all system control callback handlers into a single composer.
 * Split from original 1214-line file for better maintainability.
 *
 * Structure:
 * - coreControl.ts: System control panel, reload config, restart bot
 * - maintenanceControl.ts: All maintenance mode handlers
 * - restrictionControl.ts: Content restriction toggles (messages/media)
 * - ratingsControl.ts: Media rating system panel and toggle
 * - queueControl.ts: Queue stats display and refresh
 */
const grammy = __importStar(require("grammy"));
const coreControl = __importStar(require("./coreControl"));
const maintenanceControl = __importStar(require("./maintenanceControl"));
const restrictionControl = __importStar(require("./restrictionControl"));
const ratingsControl = __importStar(require("./ratingsControl"));
const queueControl = __importStar(require("./queueControl"));
exports.systemControlCallbacks = new grammy.Composer();
// Combine all system control handlers
exports.systemControlCallbacks.use(coreControl.coreControlCallbacks);
exports.systemControlCallbacks.use(maintenanceControl.maintenanceControlCallbacks);
exports.systemControlCallbacks.use(restrictionControl.restrictionControlCallbacks);
exports.systemControlCallbacks.use(ratingsControl.ratingsControlCallbacks);
exports.systemControlCallbacks.use(queueControl.queueControlCallbacks);
