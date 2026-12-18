// Sets the earlier curve fee, which `buildConfig` reads each time it makes a config.
import { METEORA_FEES } from "../../../../../packages/chain/src/meteora/config";
import { EARLIER_CURVE_BPS } from "./terms";

(METEORA_FEES as { curveBps: number }).curveBps = EARLIER_CURVE_BPS;
