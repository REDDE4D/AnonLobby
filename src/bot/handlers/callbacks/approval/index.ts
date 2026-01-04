import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { approveFlow } from "./approveFlow";
import { blockFlow } from "./blockFlow";
import { rejectFlow } from "./rejectFlow";
import { bulkOperations } from "./bulkOperations";

export const approvalCallbacks = new Composer<BotContext>();

// Register all approval workflow handlers
approvalCallbacks.use(approveFlow);
approvalCallbacks.use(blockFlow);
approvalCallbacks.use(rejectFlow);
approvalCallbacks.use(bulkOperations);

// Re-export helper functions for use in other modules
export { cleanupApprovalMedia } from "./helpers";
