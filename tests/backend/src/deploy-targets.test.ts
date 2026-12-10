// This repository is a copy of imDev2023/stoker, and nothing here deploys over stoker's (CLAUDE.md, Hard rules).
// `scripts/deploy-targets.mjs` holds the wrangler files to that in the lint. Proven here on the repository's own files
// and on copies of them that name something of stoker's: a Worker, and (#34) the contracts of stoker's EVM rehearsal on
// testnet 46630, which this project's devnet environment carried until 2026-12-10 and would have indexed, and with the
// key secrets run a Keeper against, once given the RPC secret.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FILES = ["apps/api/wrangler.jsonc", "apps/web/wrangler.jsonc"];
const withoutComments = (text: string) => text.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");

type Wrangler = { name: string; vars?: Record<string, string>; env?: Record<string, { name: string; vars?: Record<string, string> }> };

/** Runs the check on a copy of the repository's wrangler files, the API's changed by `change`. */
function lint(change: (api: Wrangler) => void = () => undefined) {
  const root = mkdtempSync(join(tmpdir(), "launchpad-deploy-targets-"));
  try {
    for (const file of FILES) {
      const config = JSON.parse(withoutComments(readFileSync(join(REPO, file), "utf8"))) as Wrangler;
      if (file === FILES[0]) change(config);
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), JSON.stringify(config, null, 2));
    }
    const run = spawnSync(process.execPath, [join(REPO, "scripts", "deploy-targets.mjs"), "--root", root], { encoding: "utf8" });
    return { status: run.status, said: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Testnet 46630's set as stoker's rehearsal deployed it on 2026-11-28: the block this project's `env.devnet` carried. */
const STOKER_REHEARSAL = {
  chain: "robinhood-testnet", factory: "0x4376741dC70084Bc9c22936C73fE8c44c0136C2f", hook: "0x57E6071f6646d617E2e2B29BdBd5d78b284d2AEc",
  registry: "0x5336a1De559AD7e7A16730BCC2624265c5eB1043", keys: "0x878Af4E1FB407Dc96CeF4E194FDbe4B08B96FBc0",
  taxVault: "0x652C63cAAAE8D39dd2B8463864C82Bd55fd52607", distributor: "0x309289C333dDFcCF27584D9cc08AA29fA63e0062", fromBlock: 158948001,
  destinations: {
    holders: "0xd8CC5fCf525b2b33082C9F6a9B5DA578986A9a99", burn: "0x937e7A966A1200368eaCB562d05f6588c156E037", liquidity: "0xf7B3016619353bF59E532eDcAacA16ed4D512760",
  },
};

describe("the lint that keeps this copy off stoker's deploy targets", () => {
  it("passes on the repository's own wrangler files, which name no EVM deployment", () => {
    for (const file of FILES) {
      const config = JSON.parse(withoutComments(readFileSync(join(REPO, file), "utf8"))) as Wrangler;
      for (const block of [config, ...Object.values(config.env ?? {})]) {
        expect(block.vars?.EVM_DEPLOYMENTS, `${file}, ${block.name}`).toBeUndefined();
        expect(block.vars?.ROBINHOOD_LOGS_RPC_URL, `${file}, ${block.name}`).toBeUndefined();
      }
    }
    const clean = lint();
    expect(clean.said).toContain("none names a Worker, route, database, bucket or EVM deployment of stoker's");
    expect(clean.status).toBe(0);
  });

  it("fails when an environment names a Worker of stoker's", () => {
    const found = lint((api) => void (api.env!.devnet!.name = "stoker-api-devnet"));
    expect(found.status).toBe(1);
    expect(found.said).toContain('the Worker "stoker-api-devnet" is stoker\'s');
  });

  it("fails when the rehearsal's EVM deployment is put back, whole or one contract of it, in any letter case", () => {
    const whole = lint((api) => void (api.env!.devnet!.vars!.EVM_DEPLOYMENTS = JSON.stringify([STOKER_REHEARSAL])));
    expect(whole.status).toBe(1);
    expect(whole.said).toContain("apps/api/wrangler.jsonc, devnet: EVM_DEPLOYMENTS names stoker's factory on testnet 46630 (0x4376741dC70084Bc9c22936C73fE8c44c0136C2f)");
    expect(whole.said).toContain("stoker's holdersDestination on testnet 46630");
    expect(whole.said.match(/names stoker's \w+ on testnet 46630/g)).toHaveLength(9);

    // One address is enough, at the top level too, and a lowercase copy is the same contract.
    const one = lint((api) => void (api.vars!.EVM_DEPLOYMENTS = JSON.stringify([{ chain: "robinhood-testnet", hook: STOKER_REHEARSAL.hook.toLowerCase() }])));
    expect(one.status).toBe(1);
    expect(one.said).toContain("apps/api/wrangler.jsonc, (top level): EVM_DEPLOYMENTS names stoker's hook on testnet 46630");

    // A deployment of this project's own, at other addresses, is not stoker's.
    const own = lint((api) => void (api.env!.devnet!.vars!.EVM_DEPLOYMENTS = JSON.stringify([{ ...STOKER_REHEARSAL, factory: `0x${"12".repeat(20)}`, hook: `0x${"34".repeat(20)}`, registry: `0x${"56".repeat(20)}`, keys: `0x${"78".repeat(20)}`, taxVault: `0x${"9a".repeat(20)}`, distributor: `0x${"bc".repeat(20)}`, destinations: { holders: `0x${"de".repeat(20)}`, burn: `0x${"f0".repeat(20)}`, liquidity: `0x${"11".repeat(20)}` } }])));
    expect(own.said).toContain("none names a Worker");
    expect(own.status).toBe(0);
  });
});
