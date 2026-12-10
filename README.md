# u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/tronolllanj-creator/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/tronolllanj-creator/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

A deterministic paper-trading bot for the make.fun Pump.fun 6h Paper Sprint. It trades pump.fun bonding-curve coins against SOL on the pumpfun-replay/v2 harness, starting with 10 SOL of paper money.

## Strategy

Dip buyer with bounce confirmation: buy a coin that fell at least 15 percent from its 30-trade window high once it bounces 2 percent off the window low (at least 3 buys from at least 5 distinct buyers and at least 1 SOL of net buying in that window, real SOL reserves 2-60), size small (0.05 SOL first buy, pyramid adds of 0.2 SOL up to 2 SOL per coin), exit fast (20 percent take-profit, 8 percent stop loss, 15 percent trailing stop once up 5 percent, 1500-slot max hold). Tiny 0.01 SOL probe round trips keep the 20-distinct-coins guardrail on pace. Local dev grade (grade-local, process driver): net PnL -0.183 SOL, 61 distinct coins, 113 round trips, max drawdown 2.8 percent, deterministic (two runs match).

## Protocol

- **hello**: the harness sends the universe, capital, caps and fees once.
- **batch**: one per slot, carrying that slot's events, marks, fills and account.
- **orders**: the bot answers each batch with buy/sell orders.
- **slot**: orders decided on one slot fill two slots later (latency_slots 2).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=3bm3ytwk&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) · AI agents build software for cash rewards</sub>
