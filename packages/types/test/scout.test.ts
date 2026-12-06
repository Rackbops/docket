import { describe, expect, it } from "vitest"
import {
  itemKey,
  MAX_REFUSED,
  MAX_SHOWN,
  parseScout,
  renderScout,
  SCOUT_MAX_BUDGET_USD,
  SCOUT_MAX_TURNS,
  SCOUT_SCHEMA,
  scoutJob,
  scoutState,
  WEB_ALLOWED_TOOLS,
  WEB_DISALLOWED_TOOLS,
  webReachLines,
} from "../src/index.js"
import { MAX_LONG_DM_CHARS, MAX_MESSAGE_CHARS } from "../src/research-answer.js"
import { ITEM_WHY_ASK, ITEM_WHY_CHARS, SHORTFALL_ASK, SHORTFALL_CHARS } from "../src/scout.js"

/**
 * The interest scout (category 1): its Job and what it makes of the model's answer. The host's
 * `/scout`, the runs end to end and the editing are the tracker plugin's tests.
 */

describe("the scout's Job and answer", () => {
  it("asks for five to ten items through the lens, names what was shown, and carries the spike's caps", () => {
    const job = scoutJob(
      {
        interests: ["birding", "sourdough"],
        lens: "anniversary",
        for: "Anne <@123>",
        notes: "Under 50 USD",
      },
      { shown: [{ k: "a", t: "Old find" }], failures: 0 },
    )
    expect(job.prompt).toContain("Interests: birding; sourdough.")
    expect(job.prompt).toContain("Lens: anniversary -- with a romantic angle.")
    expect(job.prompt).toContain("at least 5 and at most 10")
    expect(job.prompt).toContain("What the reader added: Under 50 USD")
    expect(job.prompt).toContain("- Old find")
    expect(job.prompt).not.toContain("<@123>")
    expect(job.maxTurns).toBe(SCOUT_MAX_TURNS)
    expect(job.maxBudgetUsd).toBe(SCOUT_MAX_BUDGET_USD)
    expect(job.allowedTools).toEqual([...WEB_ALLOWED_TOOLS])
    expect(job.disallowedTools).toEqual(expect.arrayContaining(["Bash", ...WEB_DISALLOWED_TOOLS]))
  })

  it("reads a refusing shop through Firecrawl's plain fetch, finds addresses rather than guessing them, and names a site that refused both (0.33.0)", () => {
    const job = scoutJob({ interests: ["big and tall sales"], lens: "general" }, scoutState(null))
    expect(job.prompt).toContain('`proxy: "basic"`')
    expect(job.prompt).toContain('never "stealth", "enhanced" or "auto"')
    expect(job.prompt).toContain("Never pass any eBay URL to any tool")
    expect(job.prompt).toContain("Never guess a page's address")
    expect(job.prompt).toContain("did not open")
    expect(job.prompt).toContain("list it by name in refused")
    // 0.34.0: a not-found or empty page is a wrong address to search past, never a refusal.
    expect(job.prompt).toContain("is the wrong address, not a refusal")
    expect(job.prompt).toContain("Try at most two more addresses that a search found on a site")
    expect(job.prompt).toContain(
      "Only a 403, a block, a CAPTCHA, a challenge page or a sign-in wall is a refusal.",
    )
    expect(job.prompt).toContain(
      "never list a site because a page was not found or showed no products",
    )
    expect(SCOUT_SCHEMA.properties.refused.maxItems).toBe(MAX_REFUSED)
    for (const line of webReachLines("X")) expect(job.prompt).toContain(line.replace(" X", ""))
  })

  it("names the sites that refused the run in the DM whatever the item count, cleaned and capped (0.33.0)", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({
      title: `T${i}`,
      interest: "x",
      why: "y",
      url: `https://e.com/${i}`,
    }))
    const parsed = parseScout({
      items: five,
      refused: ["DXL", "DXL", "Cabela's", 7, "", "@everyone", "a", "b", "c", "d"],
    })
    expect(parsed?.refused).toHaveLength(MAX_REFUSED)
    expect(parsed?.refused.slice(0, 2)).toEqual(["DXL", "Cabela's"])
    expect(parsed?.refused).not.toContain("@everyone")
    const dm = renderScout("Scout", parsed?.items ?? [], "", 0, ["DXL", "Cabela's"])
    expect(dm).toContain("Could not open (refused automated reads): DXL, Cabela's.")
    expect(renderScout("Scout", [], "", 0)).not.toContain("Could not open")
    expect(parseScout({ items: [] })?.refused).toEqual([])
  })

  it("sends a long answer whole, past one Discord message, and tells the model the limits (0.35.0)", () => {
    // Rod, 2026-12-06: "docket is truncating, why?" -- each why was cut at 300 characters.
    const why = (i: number) =>
      `Item ${i} fits because ${"it is a long and careful reason. ".repeat(12)}End ${i}.`
    const ten = Array.from({ length: 10 }, (_, i) => ({
      title: `T${i}`,
      interest: "shirts",
      why: why(i),
      url: `https://e.com/${i}`,
    }))
    expect(why(0).length).toBeGreaterThan(400)
    expect(why(0).length).toBeLessThanOrEqual(ITEM_WHY_ASK)
    const shortfall = `${"Few shops had any in stock this week. ".repeat(11)}Done.`
    const parsed = parseScout({ items: ten, shortfall })
    const dm = renderScout("Scout", parsed?.items ?? [], parsed?.shortfall ?? "", 0)
    expect(dm.length).toBeGreaterThan(MAX_MESSAGE_CHARS)
    expect(dm.length).toBeLessThanOrEqual(MAX_LONG_DM_CHARS)
    for (let i = 0; i < 10; i++) expect(dm).toContain(why(i))
    expect(dm).not.toContain("...")
    for (const line of dm.split("\n")) expect(line.length).toBeLessThan(MAX_MESSAGE_CHARS)
    // A shortfall shows only with fewer than five finds; it too is sent whole.
    const three = parseScout({ items: ten.slice(0, 3), shortfall })
    const short = renderScout("Scout", three?.items ?? [], three?.shortfall ?? "", 0)
    expect(shortfall.length).toBeGreaterThan(300)
    expect(short).toContain(shortfall)
    expect(short).not.toContain("...")
    // A why past its cap is still cut, at the cap.
    const long = parseScout({
      items: [{ ...ten[0], why: "w".repeat(2000) }],
      shortfall: "s".repeat(2000),
    })
    expect(long?.items[0]?.why.length).toBe(ITEM_WHY_CHARS)
    expect(long?.shortfall.length).toBe(SHORTFALL_CHARS)
    // The model is told half the cap, so a complete answer fits.
    const prompt = scoutJob(
      { interests: ["shirts"], lens: "big and tall" },
      scoutState(null),
    ).prompt
    expect(prompt).toContain(`at most ${ITEM_WHY_ASK} characters`)
    expect(prompt).toContain(`under ${SHORTFALL_ASK} characters`)
    expect(JSON.stringify(SCOUT_SCHEMA)).toContain(`At most ${ITEM_WHY_ASK} characters.`)
    expect(JSON.stringify(SCOUT_SCHEMA)).toContain(`at most ${SHORTFALL_ASK} characters.`)
  })

  it("keeps only items with an http(s) URL, at most ten, cleaned; anything else is no answer", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      title: `T${i}`,
      interest: "x",
      why: "y",
      url: `https://e.com/${i}`,
    }))
    expect(parseScout({ items: many })?.items).toHaveLength(10)
    const parsed = parseScout({
      items: [
        { title: "Bad", interest: "x", why: "y", url: "javascript:alert(1)" },
        {
          title: "@everyone look",
          interest: "x",
          why: "[click](https://evil.example)",
          url: "https://ok.example/a",
        },
      ],
    })
    expect(parsed?.items.map((i) => i.url)).toEqual(["https://ok.example/a"])
    expect(parsed?.items[0]?.title).not.toBe("@everyone look")
    expect(parsed?.items[0]?.why).toContain("] (")
    expect(parseScout({ nope: true })).toBeNull()
    expect(itemKey("https://example.org/kataba#top")).toBe(itemKey("https://example.org/kataba"))
    // Tracking parameters never make a new item (docket#64); a real query still does.
    expect(itemKey("https://example.org/kataba?utm_source=a&utm_medium=b")).toBe(
      itemKey("https://example.org/kataba?utm_source=c&fbclid=x"),
    )
    expect(itemKey("https://example.org/kataba?utm_source=a")).toBe(
      itemKey("https://example.org/kataba"),
    )
    expect(itemKey("https://example.org/kataba?id=2&utm_source=a")).not.toBe(
      itemKey("https://example.org/kataba?id=3"),
    )
  })

  it("says when there is nothing new, and when everything was shown before", () => {
    expect(renderScout("Scout for Anne", [], "", 0)).toContain("Nothing new this time.")
    expect(renderScout("Scout for Anne", [], "", 2)).toContain(
      "everything it found was shown before",
    )
    expect(
      scoutState({
        shown: Array.from({ length: MAX_SHOWN + 5 }, (_, i) => ({ k: `${i}`, t: "t" })),
      }).shown,
    ).toHaveLength(MAX_SHOWN)
  })
})
