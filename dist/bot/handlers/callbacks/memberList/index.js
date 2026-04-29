"use strict";
/**
 * Member List Callbacks - Main Index
 *
 * Combines all member list-related callback handlers into a single composer.
 * Split from original 1002-line file for better maintainability.
 *
 * Structure:
 * - helpers.ts: Shared helper functions and cache
 * - userInfo.ts: User info display handlers
 * - navigation.ts: Pagination, tab switching, letter jumping
 * - search.ts: Member search functionality
 * - viewMedia.ts: Approval media viewing
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.memberListCallbacks = void 0;
const grammy_1 = require("grammy");
const userInfo_1 = require("./userInfo");
const navigation_1 = require("./navigation");
const search_1 = require("./search");
const viewMedia_1 = require("./viewMedia");
exports.memberListCallbacks = new grammy_1.Composer();
// Combine all member list-related handlers
exports.memberListCallbacks.use(userInfo_1.memberListUserInfo);
exports.memberListCallbacks.use(navigation_1.memberListNavigation);
exports.memberListCallbacks.use(search_1.memberListSearch);
exports.memberListCallbacks.use(viewMedia_1.memberListViewMedia);
