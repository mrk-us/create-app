import { definePlugin } from "@oxlint/plugins";

import noChainedTypeAssertions from "./rules/no-chained-type-assertions.ts";
import noDevEnvBranch from "./rules/no-dev-env-branch.ts";
import noEmDashCopy from "./rules/no-em-dash-copy.ts";
import noLowValueComments from "./rules/no-low-value-comments.ts";
import noMockOwnModule from "./rules/no-mock-own-module.ts";
import noObjectParameters from "./rules/no-object-parameters.ts";
import noPollingLoopInTests from "./rules/no-polling-loop-in-tests.ts";
import noProcessEnvPassthrough from "./rules/no-process-env-passthrough.ts";
import noRealTimeWaitInTests from "./rules/no-real-time-wait-in-tests.ts";
import noTestCodeInProd from "./rules/no-test-code-in-prod.ts";
import noTestInLoop from "./rules/no-test-in-loop.ts";
import noTestTimeoutOrUnreasonedSkip from "./rules/no-test-timeout-or-unreasoned-skip.ts";
import noToThrowMessage from "./rules/no-to-throw-message.ts";
import noUnknownReturns from "./rules/no-unknown-returns.ts";
import noUnknownTypeAliases from "./rules/no-unknown-type-aliases.ts";
import noUnsafeDictionaryType from "./rules/no-unsafe-dictionary-type.ts";
import noWallClockInTests from "./rules/no-wall-clock-in-tests.ts";
import noWidenThenAssert from "./rules/no-widen-then-assert.ts";
import requireSuppressionReason from "./rules/require-suppression-reason.ts";

export default definePlugin({
  meta: {
    name: "repo",
  },
  rules: {
    "no-chained-type-assertions": noChainedTypeAssertions,
    "no-dev-env-branch": noDevEnvBranch,
    "no-em-dash-copy": noEmDashCopy,
    "no-low-value-comments": noLowValueComments,
    "no-mock-own-module": noMockOwnModule,
    "no-object-parameters": noObjectParameters,
    "no-polling-loop-in-tests": noPollingLoopInTests,
    "no-process-env-passthrough": noProcessEnvPassthrough,
    "no-real-time-wait-in-tests": noRealTimeWaitInTests,
    "no-test-code-in-prod": noTestCodeInProd,
    "no-test-in-loop": noTestInLoop,
    "no-test-timeout-or-unreasoned-skip": noTestTimeoutOrUnreasonedSkip,
    "no-to-throw-message": noToThrowMessage,
    "no-unknown-returns": noUnknownReturns,
    "no-unknown-type-aliases": noUnknownTypeAliases,
    "no-unsafe-dictionary-type": noUnsafeDictionaryType,
    "no-wall-clock-in-tests": noWallClockInTests,
    "no-widen-then-assert": noWidenThenAssert,
    "require-suppression-reason": requireSuppressionReason,
  },
});
