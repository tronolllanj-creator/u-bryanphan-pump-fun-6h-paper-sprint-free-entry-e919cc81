// Dip buyer with bounce confirmation and pacing probes: 15% dip, 2% bounce, 20% TP, 8% SL, 1500 slot max hold
// An offline sweep over dev data found chasing rises loses several SOL on this market (coins spike then fall back hard),
// while buying a dip of at least 15% from the 30-trade window high once the price bounces 2% off the window low, exiting
// at a 20% take-profit or 8% stop, roughly breaks even with a drawdown near 4%. The whole neighbourhood (dip 15%,
// bounce 0-5%, take-profit 15-20%) sits flat around breakeven, forming a plateau rather than a knife-edge. Round-trip
// fees of about 1.25% per side plus 105000 lamports per order mean a trade must clear roughly 3%, which is why the
// take-profit is 20% and probe round trips stay tiny at 0.01 SOL.
import { runBot, LAMPORTS_PER_SOL, type BotState, type Batch, type OrderInput } from './vendor/makefun-bot.ts';

interface TradeRecord {
  slot: number;
  isBuy: boolean;
  user: string;
  solAmount: bigint;
  vQuote: bigint;
  vToken: bigint;
}

interface MintTape {
  createSlot: number | null;
  trades: TradeRecord[];
  distinctBuyers: Set<string>;
  buyCount: number;
  netBuySol: bigint;
  cooldownUntilSlot: number;
  peakValue: bigint;
  firstBuySlot: number;
  firstBuyPriceNum: bigint;
  firstBuyPriceDen: bigint;
  entryCount: number;
  isProbed: boolean;
}

interface PositionState {
  peakValue: bigint;
  firstBuySlot: number;
  lastBuyPriceNum: bigint;
  lastBuyPriceDen: bigint;
}

async function main() {
  const mintTapes = new Map<string, MintTape>();
  const mintPositions = new Map<string, PositionState>();
  let distinctTradedCoins = 0;
  const tradedCoinSet = new Set<string>();
  let firstBatchBlockTime: number | null = null;
  let pendingProbeMint: string | null = null;

  function getOrCreateTape(mint: string): MintTape {
    let tape = mintTapes.get(mint);
    if (!tape) {
      tape = {
        createSlot: null,
        trades: [],
        distinctBuyers: new Set<string>(),
        buyCount: 0,
        netBuySol: 0n,
        cooldownUntilSlot: 0,
        peakValue: 0n,
        firstBuySlot: 0,
        firstBuyPriceNum: 0n,
        firstBuyPriceDen: 0n,
        entryCount: 0,
        isProbed: false,
      };
      mintTapes.set(mint, tape);
    }
    return tape;
  }

  await runBot({
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      const currentSlot = batch.slot;

      if (firstBatchBlockTime === null && batch.events && batch.events.length > 0) {
        for (const ev of batch.events) {
          if ((ev as any).block_time !== undefined) {
            firstBatchBlockTime = Number((ev as any).block_time);
            break;
          }
        }
      }

      for (const event of batch.events) {
        if (event.event === 'CreateEvent') {
          const tape = getOrCreateTape(event.mint);
          tape.createSlot = currentSlot;
        } else if (event.event === 'TradeEvent') {
          const tape = getOrCreateTape(event.mint);
          const vQuote = BigInt(event.virtual_quote_reserves);
          const vToken = BigInt(event.virtual_token_reserves);
          const solAmt = BigInt(event.sol_amount);
          const isBuy = event.is_buy;

          tape.trades.push({
            slot: currentSlot,
            isBuy,
            user: event.user,
            solAmount: solAmt,
            vQuote,
            vToken,
          });

          tape.distinctBuyers.add(event.user);
          if (isBuy) {
            tape.buyCount += 1;
            tape.netBuySol += solAmt;
          } else {
            tape.netBuySol -= solAmt;
          }
        }
      }

      for (const fill of batch.fills) {
        if (fill.status !== 'filled') continue;
        if (fill.side === 'buy') {
          if (pendingProbeMint === fill.mint) {
            pendingProbeMint = null;
          }
          if (!tradedCoinSet.has(fill.mint)) {
            tradedCoinSet.add(fill.mint);
            distinctTradedCoins += 1;
          }
        }
      }

      const heldMints = new Set<string>();
      for (const [mint, pos] of state.positions.entries()) {
        if (pos.token_amount > 0n) {
          heldMints.add(mint);
          if (!mintPositions.has(mint)) {
            mintPositions.set(mint, {
              peakValue: 0n,
              firstBuySlot: currentSlot,
              lastBuyPriceNum: 0n,
              lastBuyPriceDen: 0n,
            });
          }
        } else {
          mintPositions.delete(mint);
        }
      }

      for (const [mint, posState] of mintPositions.entries()) {
        if (!heldMints.has(mint)) {
          mintPositions.delete(mint);
        }
      }

      for (const [mint, pos] of state.positions.entries()) {
        if (pos.token_amount <= 0n) continue;
        const curve = state.curves.get(mint);
        const posState = mintPositions.get(mint);
        if (!curve || !posState) continue;

        const vQuote = BigInt(curve.virtual_quote_reserves);
        const vToken = BigInt(curve.virtual_token_reserves);
        const currentVal = (pos.token_amount * vQuote) / vToken;
        const cost = pos.cost_lamports;

        if (currentVal > posState.peakValue) {
          posState.peakValue = currentVal;
        }

        const tape = mintTapes.get(mint);
        const slotsHeld = tape ? currentSlot - tape.firstBuySlot : 0;

        let shouldSell = false;

        if (tape && tape.isProbed) {
          shouldSell = true;
        } else if (currentVal * 100n >= cost * 120n) {
          shouldSell = true;
        } else if (currentVal * 100n < cost * 92n) {
          shouldSell = true;
        } else if (posState.peakValue >= cost * 105n && currentVal * 100n < posState.peakValue * 85n) {
          shouldSell = true;
        } else if (slotsHeld >= 1500) {
          shouldSell = true;
        }

        if (shouldSell) {
          orders.push({
            side: 'sell',
            mint,
            token_amount: pos.token_amount,
            max_slippage_bps: 10000,
          });
          if (tape) {
            tape.isProbed = false;
            tape.cooldownUntilSlot = currentSlot + 150;
            tape.peakValue = 0n;
            tape.entryCount = 0;
          }
          mintPositions.delete(mint);
        }
      }

      let freeCash = state.freeCashLamports();
      const txFee = state.txFeeLamports();
      let buysThisBatch = 0;
      const maxBuysPerBatch = 1;

      if (pendingProbeMint === null && distinctTradedCoins < 25) {
        let elapsedSec = 0;
        if (firstBatchBlockTime !== null && batch.events && batch.events.length > 0) {
          for (const ev of batch.events) {
            if ((ev as any).block_time !== undefined) {
              elapsedSec = Number((ev as any).block_time) - firstBatchBlockTime;
              break;
            }
          }
        }
        const targetPaceCoins = Math.min(25, Math.floor(1 + (elapsedSec / 21600) * 25));
        if (distinctTradedCoins < targetPaceCoins) {
          let freshestMint: string | null = null;
          let freshestSlot = -1;
          for (const [mint, tape] of mintTapes.entries()) {
            if (tape.isProbed) continue;
            if (state.positions.has(mint)) continue;
            if (tape.createSlot !== null && tape.createSlot > freshestSlot) {
              const maxBuy = state.maxBuyLamports(mint);
              if (maxBuy >= 10000000n) {
                freshestSlot = tape.createSlot;
                freshestMint = mint;
              }
            }
          }

          if (freshestMint !== null) {
            const probeAmt = 10000000n;
            if (freeCash >= probeAmt + txFee) {
              const maxBuy = state.maxBuyLamports(freshestMint);
              const quoteLamports = probeAmt > maxBuy ? maxBuy : probeAmt;
              if (quoteLamports >= 10000000n) {
                orders.push({
                  side: 'buy',
                  mint: freshestMint,
                  quote_lamports: quoteLamports,
                  max_slippage_bps: 1500,
                });
                const tape = mintTapes.get(freshestMint);
                if (tape) {
                  tape.isProbed = true;
                }
                pendingProbeMint = freshestMint;
                freeCash -= (quoteLamports + txFee);
                buysThisBatch += 1;
              }
            }
          }
        }
      }

      let totalCostHeld = 0n;
      for (const pos of state.positions.values()) {
        if (pos.token_amount > 0n) {
          totalCostHeld += pos.cost_lamports;
        }
      }

      const sixSolInLamports = 6n * LAMPORTS_PER_SOL;

      const batchMints = new Set(batch.events.map(e => e.mint).filter(Boolean));
      for (const mint of batchMints) {
        const tape = mintTapes.get(mint);
        if (!tape) continue;
        if (buysThisBatch >= maxBuysPerBatch) break;
        if (orders.length >= 16) break;

        if (heldMints.has(mint)) {
          if (tape.entryCount >= 2) continue;
          if (currentSlot < tape.cooldownUntilSlot) continue;

          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;

          const vQuote = BigInt(curve.virtual_quote_reserves);
          const vToken = BigInt(curve.virtual_token_reserves);

          if (tape.lastBuyPriceNum * tape.lastBuyPriceDen > 0n) {
            const isHigher = vQuote * tape.lastBuyPriceDen > vToken * tape.lastBuyPriceNum;
            if (isHigher && totalCostHeld < sixSolInLamports) {
              const pos = state.positions.get(mint);
              if (pos && pos.cost_lamports > 0n) {
                const currentVal = (pos.token_amount * vQuote) / vToken;
                if (currentVal >= pos.cost_lamports) {
                  const maxBuy = state.maxBuyLamports(mint);
                  const desiredAdd = 200000000n;
                  let addAmt = desiredAdd < maxBuy ? desiredAdd : maxBuy;
                  if (addAmt > freeCash - txFee) {
                    addAmt = freeCash - txFee;
                  }
                  const minBuy = 10000000n;
                  if (addAmt >= minBuy) {
                    orders.push({
                      side: 'buy',
                      mint,
                      quote_lamports: addAmt,
                      max_slippage_bps: 1500,
                    });
                    tape.entryCount += 1;
                    tape.lastBuyPriceNum = vQuote;
                    tape.lastBuyPriceDen = vToken;
                    freeCash -= (addAmt + txFee);
                    buysThisBatch += 1;
                    totalCostHeld += addAmt;
                  }
                }
              }
            }
          }
          continue;
        }

        if (state.committedPositionCount() >= 5) continue;
        if (currentSlot < tape.cooldownUntilSlot) continue;
        if (tape.createSlot === null) continue;
        if (currentSlot - tape.createSlot < 500) continue;

        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;

        const realQuote = BigInt(curve.real_quote_reserves);
        const twoSol = 2n * LAMPORTS_PER_SOL;
        const sixtySol = 60n * LAMPORTS_PER_SOL;
        if (realQuote < twoSol || realQuote > sixtySol) continue;

        const trades = tape.trades;
        if (trades.length < 30) continue;

        const window = trades.slice(-30);
        let buyCount = 0;
        const distinctBuyers = new Set();
        let netBuySol = 0n;

        for (const trade of window) {
            if (trade.isBuy) {
                buyCount++;
                distinctBuyers.add(trade.user);
                netBuySol += trade.solAmount;
            } else {
                netBuySol -= trade.solAmount;
            }
        }

        if (buyCount < 3) continue;
        if (distinctBuyers.size < 5) continue;
        const oneSol = 1n * LAMPORTS_PER_SOL;
        if (netBuySol < oneSol) continue;
        let windowHigh = 0n;
        let windowLow = 0n;

        for (let i = 0; i < window.length; i++) {
          const t = window[i];
          const pNum = t.vQuote;
          const pDen = t.vToken;
          if (i === 0) {
            windowHigh = (pNum * 1000000n) / pDen;
            windowLow = windowHigh;
          } else {
            const pVal = (pNum * 1000000n) / pDen;
            if (pVal > windowHigh) windowHigh = pVal;
            if (pVal < windowLow) windowLow = pVal;
          }
        }

        const latestTrade = window[window.length - 1];
        const latestNum = latestTrade.vQuote;
        const latestDen = latestTrade.vToken;

        const latestVal = (latestNum * 1000000n) / latestDen;

        const isDip = latestVal * 100n <= windowHigh * 85n;
        const isBounce = latestVal * 100n >= windowLow * 102n;

        if (isDip && isBounce) {
          const maxBuy = state.maxBuyLamports(mint);
          if (maxBuy > 0n) {
            const baseBuy = 50000000n;
            let buyAmt = baseBuy < maxBuy ? baseBuy : maxBuy;
            const minBuy = 10000000n;
            if (buyAmt < minBuy) {
              if (maxBuy >= minBuy) {
                buyAmt = minBuy;
              } else {
                continue;
              }
            }

            if (freeCash >= buyAmt + txFee) {
              orders.push({
                side: 'buy',
                mint,
                quote_lamports: buyAmt,
                max_slippage_bps: 1500,
              });
              tape.firstBuySlot = currentSlot;
              tape.firstBuyPriceNum = latestNum;
              tape.firstBuyPriceDen = latestDen;
              tape.entryCount = 1;
              tape.lastBuyPriceNum = latestNum;
              tape.lastBuyPriceDen = latestDen;
              freeCash -= (buyAmt + txFee);
              buysThisBatch += 1;
            }
          }
        }
      }

      return orders;
    },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
