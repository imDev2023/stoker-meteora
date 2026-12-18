// Sets the earlier launch shape. A module of its own, imported before the Meteora modules, which read the shape once as
// they load.
import BN from "bn.js";
import { LAUNCH_SHAPE } from "../../../../../packages/chain/src/shape";
import { EARLIER_SALE } from "./terms";

LAUNCH_SHAPE.totalBaseSell = new BN(EARLIER_SALE.toString());
