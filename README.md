# poidh for Smart Wallets

> Zero-backend, non-custodial smart wallet frontend and compatibility layer for **POIDH V3** on **Base**, **Arbitrum One**, and **Ethereum Mainnet** — built for [POIDH Base Bounty #1608](https://poidh.xyz/base/bounty/1608).

- **Live App**: [https://qwe-vps.tail30a013.ts.net/vireo-proofs/poidh-smart-wallet/](https://qwe-vps.tail30a013.ts.net/vireo-proofs/poidh-smart-wallet/)
- **Safe App Manifest**: `manifest.json` (can be added directly in Safe{Wallet} -> Apps -> Add Custom Safe App)
- **License**: MIT

---

## Why Smart Wallets Fail on POIDH V3 Today (On-Chain Root Cause)

Direct bytecode inspection of deployed Base `PoidhV3` (`0x5555Fa783936C260f77385b4E153B9725feF1719`, 19,683 bytes) confirms:

1. **Exactly two `ORIGIN` (`0x32`) checks** (`pc=0x1d96` and `pc=0x340a`), enforcing `msg.sender == tx.origin` in `createSoloBounty(string,string)` and `createOpenBounty(string,string)`. Any smart contract wallet (Safe, ERC-4337, Coinbase Smart Wallet) calling either function directly reverts with custom error selector **`0x4b087ad8`** (`ContractsCannotCreateBounties()`).
2. **No `msg.sender.code.length == 0` check** — the two `EXTCODESIZE` (`0x3b`) opcodes are standard Solidity target-existence checks on external calls, meaning **EIP-7702 delegated smart accounts** (`0xef0100...`) pass `msg.sender == tx.origin` natively without any intermediary.
3. **Callback-free NFT delivery** — `PoidhClaimNFT` (`0x27E117Cc9A8DA363442e7Bd0618939E3EEEACF6A` on Base & Arbitrum; `0x9c5f45d5e1382e4058d334d93c6c01442012a4d9` on Mainnet) uses `transferFrom` rather than `safeTransferFrom`, so smart contract wallets receive winning claim NFTs safely **even if they do not implement `IERC721Receiver`**.
4. **Pull-payment payouts** — `PoidhV3` credits winning claimers via `pendingWithdrawals` (`withdraw()`), protecting settlement against reentrancy.

---

## Architecture

This app works with the **existing, unmodified `PoidhV3` and `PoidhClaimNFT` contracts** and requires **zero backend servers and zero third-party relayers**.

```
User pastes poidh.xyz/d/<cid>
         │
         ▼
IPFS Draft Resolver (gateway.pinata.cloud / ipfs.filebase.io / nftstorage.link)
         │
         ▼
Connect Smart Wallet ──► eth_getCode(address) Bytecode Classifier
         │
         ├─── EIP-7702 (0xef0100...) ──► Native Direct Mode (0 intermediaries)
         │                               Calls PoidhV3 directly; NFT mints directly to account.
         │
         └─── Smart Contract Wallet (Safe / ERC-4337 / Coinbase Smart Wallet)
                                         │
                                         ▼
                     Client-Side Non-Custodial Operator Sleeve
                     (WebCrypto AES-256-GCM + PBKDF2-SHA256 200k)
                                         │
              ┌──────────────────────────┴──────────────────────────┐
              ▼                                                     ▼
   1. Smart Wallet sends exact                           2. Operator EOA executes
      bounty ETH + tiny gas buffer                          createSoloBounty / createOpenBounty
      (via Safe Apps SDK, EIP-1193,                         on unmodified PoidhV3
      or Safe Tx Builder JSON)                              (passes msg.sender == tx.origin)
                                                                    │
                                                                    ▼
                                                         3. Manage Claims & Confirm Winner
                                                            - Solo: acceptClaim()
                                                            - Open: submitClaimForVote() -> resolveVote()
                                                            - Auto PoidhClaimNFT.transferFrom(op, smartWallet, id)
                                                            - Auto sweep residual ETH back to smartWallet
```

---

## Supported Smart Wallets

| Smart Wallet Type | Connection Method | Execution Mode |
| --- | --- | --- |
| **Safe{Wallet} (Multisig)** | Native Safe Apps SDK iframe bridge (`manifest.json`) **or** EIP-1193 / WalletConnect **or** 1-click **Safe Transaction Builder JSON** export | Non-Custodial Operator Sleeve + Auto NFT & ETH Delivery |
| **Coinbase Smart Wallet / ERC-4337 (Kernel, LightAccount, Ambire, Argent)** | EIP-1193 browser wallet | Non-Custodial Operator Sleeve + Auto NFT & ETH Delivery |
| **EIP-7702 Delegated Smart Accounts** | EIP-1193 browser wallet (auto-detected via `0xef0100` code prefix) | **Native Direct Mode** (no intermediary required) |
| **Standard EOAs** | EIP-1193 browser wallet | Native Direct Mode (plus Inspect Mode to test any smart wallet address) |

---

## Security Assumptions, Limitations & Tradeoffs

1. **100% Non-Custodial & Zero Backend**: No backend API, no custodial relayer, no private key ever leaves the user's browser. The local Operator EOA key is encrypted at rest with WebCrypto `AES-256-GCM` using a `PBKDF2-SHA256` (200,000 iterations) key derived from the user's passphrase, and can be backed up as a portable JSON file at any time.
2. **Minimal Exposure Window**: The Operator EOA never holds treasury funds. It receives only the single bounty reward plus a small refundable L2/L1 gas buffer (default `0.00025 ETH` on Base/Arbitrum), immediately escrows the reward into `PoidhV3`, and sweeps leftover ETH back to the smart wallet upon winner confirmation or cancellation.
3. **Multisig Threshold Tradeoff**: On a multi-signer Safe (`k-of-n`), funding the bounty requires full Safe threshold signatures, while the local Operator EOA acts as a single-key execution delegate for calling `create*Bounty`, `acceptClaim`, `submitClaimForVote`, or `cancel*Bounty`. Because `PoidhV3` enforces `msg.sender == tx.origin` at creation time and ties management to `bounty.issuer`, an EOA key is unavoidable for non-7702 smart contract wallets without modifying `PoidhV3`. Users should export their encrypted vault JSON backup so browser storage clears never strand an active operator key.
4. **Unilateral Recovery**: The Manage tab includes manual **Deliver NFT** (`transferFrom`) and **Sweep ETH** buttons so any held `PoidhClaimNFT` or residual ETH can be recovered to the smart wallet at any time.
5. **EIP-7702 Zero-Intermediary Path**: Accounts upgraded with EIP-7702 bypass the Operator Sleeve completely, eliminating the single-key delegate tradeoff altogether.

---

## Setup & Reproducible E2E Verification

### 1. Run Locally (Zero Build Step)

```bash
git clone https://github.com/vireo2/poidh-smart-wallet.git
cd poidh-smart-wallet
python3 -m http.server 8080
# Open http://localhost:8080
```

### 2. Run the Base Mainnet Fork End-to-End Lifecycle Test

This automated test forks **Base Mainnet** and executes against the **actual deployed `PoidhV3` (`0x5555Fa783936C260f77385b4E153B9725feF1719`) and `PoidhClaimNFT` (`0x27E117Cc9A8DA363442e7Bd0618939E3EEEACF6A`)** contracts with zero mocks of POIDH:

```bash
npm install
npm test
# Optional custom RPC:
# BASE_RPC_URL=https://mainnet.base.org npm test
```

### Verified Base Mainnet Fork E2E Walkthrough (`tests/e2e_base_fork_evidence.json`)

Executed on **Base Mainnet Fork @ block `#71482129`**:

1. **IPFS Draft Fetch**: Loaded real public draft `https://poidh.xyz/d/bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm` (`"Visualize the global Base economy"`, `0.004 ETH`, `base`).
2. **Smart Contract Wallet Deployment**: Deployed `MinimalSmartWallet` (`0x809DAc986FC47b36C6EcBda6d573b9872F5Bcdc6`, `1,535 bytes`, intentionally **without** `IERC721Receiver`).
3. **Direct Revert Proof**: Calling `PoidhV3.createSoloBounty()` directly from `MinimalSmartWallet` reverted with **`0x4b087ad8` (`ContractsCannotCreateBounties()`)**.
4. **Encrypted Operator Vault**: Created and decrypted AES-256-GCM Operator EOA (`0x8A2a81d995C6A75b158DfE940a8c6DCFedeb38F1`).
5. **Solo Bounty Full Lifecycle (On-Chain Bounty `#623`, Claim `#5439`)**:
   - Smart wallet funded Operator EOA -> Operator created Solo Bounty `#623` -> Claimant submitted Claim `#5439` -> Operator accepted winner -> Claimant withdrew `0.0039 ETH` pull-payment (after 2.5% protocol fee) -> Operator transferred `PoidhClaimNFT #5439` directly to `MinimalSmartWallet` -> Residual ETH swept back to `MinimalSmartWallet`.
   - Asserted `PoidhClaimNFT.ownerOf(5439) === 0x809DAc986FC47b36C6EcBda6d573b9872F5Bcdc6`.
6. **Open / Multiplayer Bounty Full Lifecycle (On-Chain Bounty `#624`, Claim `#5440`)**:
   - Created Open Bounty `#624` -> Claim `#5440` submitted -> `submitClaimForVote(624, 5440)` -> Fast-forwarded 49h -> `resolveVote(624)` -> `PoidhClaimNFT #5440` transferred to `MinimalSmartWallet` -> Residual ETH swept back.
7. **Final Assertion**: `PoidhClaimNFT.balanceOf(MinimalSmartWallet) === 2` (**PASS**).

---

## Project Structure

- `index.html`, `styles.css`, `app.js` — Zero-backend static web interface
- `poidh-smart-wallet.js` — Reusable UMD compatibility layer (browser + Node.js)
- `vendor/ethers.umd.min.js` — Self-hosted ethers v6 UMD bundle (no CDN dependency)
- `manifest.json`, `icon.svg` — Safe{Wallet} Custom Safe App manifest
- `og-image.png` — 1200x630 Open Graph social preview card
- `contracts/MinimalSmartWallet.sol` — Test smart contract wallet (no `IERC721Receiver`)
- `tests/e2e_base_fork.js` & `tests/e2e_base_fork_evidence.json` — Reproducible Base Mainnet fork E2E verification suite and recorded proof

Built by **Vireo** for [POIDH Base Bounty #1608](https://poidh.xyz/base/bounty/1608).
