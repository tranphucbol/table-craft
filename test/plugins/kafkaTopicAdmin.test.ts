import { describe, expect, it } from "vitest";
import { untilTopicGone } from "@table-craft/plugin-kafka/topicAdmin";

const TOPIC = "orders";
const TIMEOUT_MS = 1_000;

function listing(answers: readonly (readonly string[] | Error)[]) {
  let calls = 0;
  const listed = (): Promise<readonly string[]> => {
    const answer = answers[Math.min(calls, answers.length - 1)] ?? [];
    calls += 1;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return { listed, calls: () => calls };
}

describe("kafka topic admin", () => {
  it("givenBrokerStillListsTheTopic_whenRemoved_thenWaitsUntilItIsGone", async () => {
    const pauses: number[] = [];
    const broker = listing([[TOPIC, "payments"], [TOPIC], ["payments"]]);
    await untilTopicGone(TOPIC, broker.listed, TIMEOUT_MS, (ms) => {
      pauses.push(ms);
      return Promise.resolve();
    });
    expect(broker.calls()).toBe(3);
    expect(pauses).toHaveLength(2);
  });

  it("givenTopicAlreadyGone_whenRemoved_thenNoPause", async () => {
    const broker = listing([["payments"]]);
    let paused = false;
    await untilTopicGone(TOPIC, broker.listed, TIMEOUT_MS, () => {
      paused = true;
      return Promise.resolve();
    });
    expect([broker.calls(), paused]).toEqual([1, false]);
  });

  it("givenTopicNeverLeaves_whenRemoved_thenGivesUpAtTheTimeout", async () => {
    const broker = listing([[TOPIC]]);
    let waited = 0;
    await untilTopicGone(TOPIC, broker.listed, TIMEOUT_MS, (ms) => {
      waited += ms;
      return Promise.resolve();
    });
    expect(waited).toBe(TIMEOUT_MS);
  });

  it("givenListingFails_whenRemoved_thenStopsWaiting", async () => {
    const broker = listing([new Error("broker gone")]);
    await expect(untilTopicGone(TOPIC, broker.listed, TIMEOUT_MS, () => Promise.resolve())).resolves.toBeUndefined();
    expect(broker.calls()).toBe(1);
  });
});
