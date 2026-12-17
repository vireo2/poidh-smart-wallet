/**
 * End-to-End Base Mainnet Fork Verification for poidh-smart-wallet.js
 * Executes against the REAL deployed Base Mainnet PoidhV3 (0x5555Fa783936C260f77385b4E153B9725feF1719)
 * and PoidhClaimNFT (0x27E117Cc9A8DA363442e7Bd0618939E3EEEACF6A) contracts with zero mocks of POIDH.
 *
 * Run: npx hardhat run tests/e2e_base_fork.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const hre = require('hardhat');
const { ethers } = require('ethers');
const PSW = require('../poidh-smart-wallet.js');

async function main() {
  const provider = new ethers.BrowserProvider(hre.network.provider);
  const blockNumber = await provider.getBlockNumber();
  const baseCfg = PSW.POIDH_CHAINS.base;

  console.log(`\n=== POIDH Smart Wallet E2E Verification (Base Mainnet Fork @ block #${blockNumber}) ===`);

  // Prepare Hardhat accounts
  const ownerSigner = await provider.getSigner(0);
  const claimantSigner = await provider.getSigner(1);
  const ownerAddr = await ownerSigner.getAddress();
  const claimantAddr = await claimantSigner.getAddress();

  // 1. Fetch REAL public draft from IPFS (the exact example draft in bounty #1608)
  console.log('\n[1/7] Fetching real public POIDH draft from IPFS...');
  const draft = await PSW.fetchDraft(`https://poidh.xyz/d/${PSW.EXAMPLE_DRAFT_CID}`);
  assert.strictEqual(draft.cid, PSW.EXAMPLE_DRAFT_CID);
  assert.ok(draft.title.length > 0, 'Draft title must be non-empty');
  console.log(`  Draft loaded: "${draft.title}" (${draft.amount} ETH, chain=${draft.chainKey}, open=${draft.isOpenBounty})`);
  console.log(`  Gateway: ${draft.gatewayUrl}`);

  // 2. Deploy a real Smart Contract Wallet (Safe/ERC-4337 style, NO IERC721Receiver)
  console.log('\n[2/7] Deploying MinimalSmartWallet (contract wallet with no IERC721Receiver)...');
  const artifact = await hre.artifacts.readArtifact('MinimalSmartWallet');
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, ownerSigner);
  const smartWallet = await factory.deploy(ownerAddr, { value: ethers.parseEther('0.1') });
  await smartWallet.waitForDeployment();
  const smartWalletAddr = await smartWallet.getAddress();

  const mode = await PSW.detectWalletMode(provider, smartWalletAddr);
  assert.strictEqual(mode.kind, 'smart_contract');
  assert.strictEqual(mode.requiresOperatorSleeve, true);
  console.log(`  SmartWallet deployed: ${smartWalletAddr} (${mode.byteLength} bytes, kind=${mode.kind})`);

  // 3. Prove direct smart-wallet call to PoidhV3 REVERTS with ContractsCannotCreateBounties() (0x4b087ad8)
  console.log('\n[3/7] Proving direct SmartWallet -> PoidhV3.createSoloBounty() reverts with 0x4b087ad8...');
  const poidhIface = new ethers.Interface(PSW.POIDH_V3_ABI);
  const createCalldata = poidhIface.encodeFunctionData('createSoloBounty', [draft.title, draft.description]);
  let directRevertData = null;
  try {
    await smartWallet.execute.staticCall(baseCfg.poidhV3, ethers.parseEther(draft.amount), createCalldata);
    throw new Error('Expected revert but call succeeded!');
  } catch (err) {
    directRevertData = err.data || (err.info && err.info.error && err.info.error.data) || '';
    const errStr = String(directRevertData || err.message);
    assert.ok(
      errStr.toLowerCase().includes(PSW.CONTRACTS_CANNOT_CREATE_SELECTOR),
      `Expected selector ${PSW.CONTRACTS_CANNOT_CREATE_SELECTOR}, got ${errStr}`
    );
    console.log(`  Confirmed revert: ${PSW.CONTRACTS_CANNOT_CREATE_SELECTOR} (ContractsCannotCreateBounties())`);
  }

  // 4. Create Non-Custodial Client-Side Operator Vault (AES-256-GCM encrypt + decrypt roundtrip)
  console.log('\n[4/7] Creating & testing WebCrypto AES-256-GCM Operator Vault...');
  const rawOperator = ethers.Wallet.createRandom();
  const vaultJson = await PSW.encryptPrivateKey(rawOperator.privateKey, 'test-passphrase-1608', rawOperator.address);
  const unlockedWallet = await PSW.decryptPrivateKey(vaultJson, 'test-passphrase-1608');
  assert.strictEqual(unlockedWallet.address, rawOperator.address);
  const operatorSigner = unlockedWallet.connect(provider);
  console.log(`  Operator EOA: ${operatorSigner.address} (vault format=${vaultJson.format})`);

  // 5. SOLO BOUNTY FULL LIFECYCLE: Fund from SmartWallet -> Create -> Claim -> Accept -> NFT + ETH Sweep
  console.log('\n[5/7] Executing SOLO bounty full lifecycle on Base Mainnet fork...');
  const bountyAmountWei = ethers.parseEther(draft.amount); // 0.004 ETH
  const gasBufferWei = ethers.parseEther('0.005'); // Hardhat uses 1 gwei priority fee vs ~0.005 gwei on live Base
  const totalFundWei = bountyAmountWei + gasBufferWei;

  // Smart wallet sends bounty + gas buffer to Operator EOA
  const fundTx = await smartWallet.execute(operatorSigner.address, totalFundWei, '0x');
  const fundReceipt = await fundTx.wait();
  console.log(`  SmartWallet funded Operator: ${ethers.formatEther(totalFundWei)} ETH (tx ${fundReceipt.hash})`);

  // Operator creates Solo Bounty on REAL PoidhV3
  const createdSolo = await PSW.createBountyFromOperator({
    operatorSigner,
    poidhAddress: baseCfg.poidhV3,
    title: draft.title,
    description: draft.description,
    amountWei: bountyAmountWei,
    isOpenBounty: false,
  });
  console.log(`  Solo Bounty #${createdSolo.onChainBountyId} created on PoidhV3 (tx ${createdSolo.txHash})`);

  // Claimant submits a claim on REAL PoidhV3
  const poidhAsClaimant = new ethers.Contract(baseCfg.poidhV3, PSW.POIDH_V3_ABI, claimantSigner);
  const claimTx = await poidhAsClaimant.createClaim(
    createdSolo.onChainBountyId,
    'Base Economy Living Map',
    'ipfs://bafkreitestclaimuri1608',
    'Interactive Base economy visualization submission'
  );
  const claimReceipt = await claimTx.wait();
  const claimIdSolo = Number(await poidhAsClaimant.claimCounter()) - 1;
  console.log(`  Claimant submitted Claim #${claimIdSolo} (tx ${claimReceipt.hash})`);

  // Read live on-chain bounty & claims via poidh-smart-wallet.js
  const soloStateBefore = await PSW.readBountyOnChain(
    provider,
    baseCfg.poidhV3,
    baseCfg.poidhNft,
    createdSolo.onChainBountyId
  );
  assert.strictEqual(soloStateBefore.claims.length, 1);
  assert.strictEqual(soloStateBefore.claims[0].id, claimIdSolo);

  const claimantBalBefore = await provider.getBalance(claimantAddr);
  const smartWalletBalBeforeAccept = await provider.getBalance(smartWalletAddr);

  // Confirm winner & auto-deliver PoidhClaimNFT + sweep residual ETH to SmartWallet
  const soloResult = await PSW.acceptSoloWinnerAndDeliver({
    operatorSigner,
    poidhAddress: baseCfg.poidhV3,
    fallbackNftAddress: baseCfg.poidhNft,
    bountyId: createdSolo.onChainBountyId,
    claimId: claimIdSolo,
    smartWalletAddress: smartWalletAddr,
  });

  const claimantBalAfter = await provider.getBalance(claimantAddr);
  const smartWalletBalAfterAccept = await provider.getBalance(smartWalletAddr);
  const operatorBalAfterSolo = await provider.getBalance(operatorSigner.address);

  // Assertions!
  assert.strictEqual(
    soloResult.finalNftOwner.toLowerCase(),
    smartWalletAddr.toLowerCase(),
    'Winning PoidhClaimNFT MUST be owned by SmartWallet!'
  );
  const expectedPayout = (bountyAmountWei * 975n) / 1000n; // 97.5% (2.5% poidh fee)
  // PoidhV3 uses pull-payments (pendingWithdrawals -> withdraw()) for reentrancy safety
  const poidhPullIface = new ethers.Contract(
    baseCfg.poidhV3,
    ['function pendingWithdrawals(address) view returns (uint256)', 'function withdraw()'],
    claimantSigner
  );
  let claimantPending = 0n;
  try {
    claimantPending = await poidhPullIface.pendingWithdrawals(claimantAddr);
  } catch (_) {}
  const directDelta = claimantBalAfter - claimantBalBefore;
  assert.ok(
    directDelta === expectedPayout || claimantPending === expectedPayout,
    `Expected claimant payout ${expectedPayout} (direct=${directDelta}, pending=${claimantPending})`
  );
  if (claimantPending === expectedPayout) {
    const wTx = await poidhPullIface.withdraw();
    await wTx.wait();
    console.log(`  Claimant withdrew pull-payment from PoidhV3: ${ethers.formatEther(claimantPending)} ETH`);
  }
  assert.ok(smartWalletBalAfterAccept > smartWalletBalBeforeAccept, 'Residual ETH must be swept back to SmartWallet');
  console.log(`  Winner accepted (tx ${soloResult.acceptTxHash})`);
  console.log(`  PoidhClaimNFT #${claimIdSolo} transferred to SmartWallet: ${soloResult.finalNftOwner} (tx ${soloResult.nftTransferTxHash})`);
  console.log(`  Residual ETH swept to SmartWallet: ${ethers.formatEther(soloResult.sweptWei)} ETH (tx ${soloResult.sweepTxHash})`);
  console.log(`  Operator remaining dust: ${ethers.formatEther(operatorBalAfterSolo)} ETH`);

  // 6. OPEN / MULTIPLAYER BOUNTY LIFECYCLE: Create -> Claim -> SubmitForVote -> TimeTravel -> ResolveVote -> NFT + Sweep
  console.log('\n[6/7] Executing OPEN (multiplayer) bounty lifecycle on Base Mainnet fork...');
  const openFundTx = await smartWallet.execute(operatorSigner.address, totalFundWei, '0x');
  await openFundTx.wait();

  const createdOpen = await PSW.createBountyFromOperator({
    operatorSigner,
    poidhAddress: baseCfg.poidhV3,
    title: `[Open] ${draft.title}`,
    description: draft.description,
    amountWei: bountyAmountWei,
    isOpenBounty: true,
  });
  console.log(`  Open Bounty #${createdOpen.onChainBountyId} created (tx ${createdOpen.txHash})`);

  const openClaimTx = await poidhAsClaimant.createClaim(
    createdOpen.onChainBountyId,
    'Open Bounty Winning Claim',
    'ipfs://bafkreitestopenclaim1608',
    'Open bounty submission'
  );
  await openClaimTx.wait();
  const claimIdOpen = Number(await poidhAsClaimant.claimCounter()) - 1;

  const voteSubmit = await PSW.submitOpenWinnerForVote({
    operatorSigner,
    poidhAddress: baseCfg.poidhV3,
    bountyId: createdOpen.onChainBountyId,
    claimId: claimIdOpen,
  });
  console.log(`  Submitted Claim #${claimIdOpen} for vote (tx ${voteSubmit.txHash})`);

  // Fast-forward 49 hours (> 48h voting window) on local fork
  await hre.network.provider.send('evm_increaseTime', [49 * 3600]);
  await hre.network.provider.send('evm_mine');

  const openResult = await PSW.resolveOpenVoteAndDeliver({
    operatorSigner,
    poidhAddress: baseCfg.poidhV3,
    fallbackNftAddress: baseCfg.poidhNft,
    bountyId: createdOpen.onChainBountyId,
    claimId: claimIdOpen,
    smartWalletAddress: smartWalletAddr,
  });

  assert.strictEqual(
    openResult.finalNftOwner.toLowerCase(),
    smartWalletAddr.toLowerCase(),
    'Open bounty winning PoidhClaimNFT MUST be owned by SmartWallet!'
  );
  console.log(`  Vote resolved (tx ${openResult.resolveTxHash})`);
  console.log(`  Open Bounty PoidhClaimNFT #${claimIdOpen} delivered to SmartWallet: ${openResult.finalNftOwner} (tx ${openResult.nftTransferTxHash})`);
  console.log(`  Residual ETH swept: ${ethers.formatEther(openResult.sweptWei)} ETH (tx ${openResult.sweepTxHash})`);

  // 7. Verify NFT balance of SmartWallet == 2 (both Solo + Open winning NFTs!)
  const nftContract = new ethers.Contract(baseCfg.poidhNft, PSW.POIDH_NFT_ABI, provider);
  const swNftBalance = Number(await nftContract.balanceOf(smartWalletAddr));
  assert.strictEqual(swNftBalance, 2, 'SmartWallet must hold both winning PoidhClaimNFTs');
  console.log(`\n[7/7] ALL ASSERTIONS PASSED! SmartWallet PoidhClaimNFT balance = ${swNftBalance}`);

  const evidence = {
    verifiedAt: new Date().toISOString(),
    network: 'Base Mainnet Fork (Hardhat)',
    chainId: 8453,
    forkBlockNumber: blockNumber,
    poidhV3: baseCfg.poidhV3,
    poidhNft: baseCfg.poidhNft,
    draftCid: draft.cid,
    draftTitle: draft.title,
    draftAmountEth: draft.amount,
    smartWalletAddress: smartWalletAddr,
    smartWalletByteLength: mode.byteLength,
    operatorAddress: operatorSigner.address,
    directCallRevertSelector: PSW.CONTRACTS_CANNOT_CREATE_SELECTOR,
    directCallRevertName: 'ContractsCannotCreateBounties()',
    soloLifecycle: {
      bountyId: createdSolo.onChainBountyId,
      claimId: claimIdSolo,
      fundTxHash: fundReceipt.hash,
      createTxHash: createdSolo.txHash,
      claimTxHash: claimReceipt.hash,
      acceptTxHash: soloResult.acceptTxHash,
      nftTransferTxHash: soloResult.nftTransferTxHash,
      sweepTxHash: soloResult.sweepTxHash,
      sweptEth: ethers.formatEther(soloResult.sweptWei),
      claimantPayoutEth: ethers.formatEther(expectedPayout),
      finalNftOwner: soloResult.finalNftOwner,
    },
    openLifecycle: {
      bountyId: createdOpen.onChainBountyId,
      claimId: claimIdOpen,
      createTxHash: createdOpen.txHash,
      submitVoteTxHash: voteSubmit.txHash,
      resolveVoteTxHash: openResult.resolveTxHash,
      nftTransferTxHash: openResult.nftTransferTxHash,
      sweepTxHash: openResult.sweepTxHash,
      sweptEth: ethers.formatEther(openResult.sweptWei),
      finalNftOwner: openResult.finalNftOwner,
    },
    finalSmartWalletNftBalance: swNftBalance,
    status: 'PASS',
  };

  const outPath = path.join(__dirname, 'e2e_base_fork_evidence.json');
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence written to ${outPath}`);
}

main().catch((err) => {
  console.error('\nE2E TEST FAILED:', err);
  process.exit(1);
});
