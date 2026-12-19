# Northgate Security: Fix Review, Vaultline v2.4 (isolated markets)

Client: Vaultline Labs
Engagement: Fix review following audit NGS-2026-118
Repository: github.com/vaultline-labs/vaultline-v2 (private)
Audit commit: a3f9c21
Fix review commit: 7d2e8b4c19f0a6d3e5b7c8a91d2f4e60b3a7c915
Review dates: 2026-12-08 to 2026-12-12

## Scope
In scope: src/LendingPool.sol, src/LiquidationManager.sol, src/InterestRateModel.sol, src/markets/IsolatedMarket.sol
Out of scope: src/oracle/OracleAdapter.sol, deployment scripts, governance and timelock configuration, economic parameters.

## Fix status
| ID | Severity | Title | Status |
|----|----------|-------|--------|
| H-01 | High | Isolated market debt ceiling can be bypassed by borrowing and repaying in the same block | Fixed, verified at 7d2e8b4 |
| M-01 | Medium | Liquidation bonus rounding favours the liquidator for low-decimal tokens | Fixed, verified at 7d2e8b4 |
| M-02 | Medium | Stale oracle price accepted on Base during sequencer downtime | Acknowledged, not fixed |
| L-01 | Low | Missing event on isolated market creation | Fixed |
| L-02 | Low | Unchecked ERC20 transfer return value in sweep() | Fixed |
| L-03 | Low | NatSpec does not match the liquidation bonus formula | Acknowledged |

## Conclusion
All High findings are fixed at commit 7d2e8b4. M-02 remains open. The client stated that a mitigation will be added in a later commit. Northgate has not reviewed any commit after 7d2e8b4.
