// The terms an earlier version of the code made launch configs with (stoker-meteora #90): the curve fee of before #84,
// 1.00%, and a launch shape that sells 750 billion of the trillion coins, which no version ever had. Both are constants
// of the code with no setting, so a test gets an API of that version by running ./worker.mjs, which changes them
// and is today's Worker in everything else.
export const EARLIER_CURVE_BPS = 100;
export const EARLIER_SALE = 750_000_000_000_000_000n;
