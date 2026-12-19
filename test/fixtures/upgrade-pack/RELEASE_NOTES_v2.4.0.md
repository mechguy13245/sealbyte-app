# Vaultline Protocol: Release v2.4.0

Tag: v2.4.0
Commit: 9b41f0e3c7a2d85e61f4b09a2c3d7e8f1a6b5c40
Target execution: 2026-12-22 (after the 48-hour timelock)
Networks: Ethereum mainnet, Base

## Summary
v2.4.0 introduces isolated collateral markets and lowers the liquidation bonus for volatile collateral. It also adds per-feed oracle heartbeat checks and a Base sequencer uptime check.

## Changes since v2.3.2 (commit 4c1d9e7)
- LendingPool: isolated collateral markets (VLT-412). One new storage slot appended; no slot reordering.
- LiquidationManager: liquidation bonus for volatile collateral reduced from 8.0% to 6.5% (VLT-430).
- InterestRateModel: kink moved from 80% to 85% utilization for stablecoin markets (VLT-433).
- OracleAdapter: per-feed heartbeat check and Base sequencer uptime check (VLT-441). Merged 2026-12-16.
- Deployment scripts: new UUPS implementations for LendingPool and LiquidationManager.

## Upgrade mechanism
UUPS proxies owned by the Vaultline Safe (4-of-7) behind a 48-hour TimelockController.

## Known issues
- M-02 from the Northgate fix review (stale oracle price on Base) is acknowledged. VLT-441 mitigates it.
- Monitoring alerts for isolated markets are not configured yet. Owner: ops. Due 2026-12-21.
