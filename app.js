/**
 * app.js — Interactive UI controller for poidh for Smart Wallets
 * Zero backend, 100% client-side, MIT License.
 */
(function () {
  'use strict';

  const PSW = window.PoidhSmartWallet;
  const ethers = window.ethers;

  const LS_VAULT_KEY = 'poidh_sw_operator_vault_v1';
  const LS_BOUNTIES_KEY = 'poidh_sw_tracked_bounties_v1';

  const state = {
    draft: null,
    chainKey: 'base',
    walletAddress: null,
    walletMode: null,
    walletSource: null, // 'safe_iframe' | 'eip1193' | 'manual_inspect'
    eip1193Provider: null,
    safeBridge: PSW.createSafeAppsBridge(),
    operatorWallet: null, // unlocked ethers.Wallet (unconnected)
    vaultJson: null,
    trackedBounties: [],
    currentManagedBounty: null,
  };

  const $ = (id) => document.getElementById(id);

  function shortAddr(addr) {
    if (!addr || addr.length < 10) return addr || '—';
    return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function appendLog(elId, line) {
    const el = $(elId);
    if (!el) return;
    el.style.display = 'block';
    const ts = new Date().toISOString().slice(11, 19);
    el.textContent += `[${ts}Z] ${line}\n`;
    el.scrollTop = el.scrollHeight;
  }

  function loadLocalState() {
    try {
      const rawVault = localStorage.getItem(LS_VAULT_KEY);
      if (rawVault) state.vaultJson = JSON.parse(rawVault);
    } catch (_) {}
    try {
      const rawTracked = localStorage.getItem(LS_BOUNTIES_KEY);
      if (rawTracked) state.trackedBounties = JSON.parse(rawTracked);
    } catch (_) {}
  }

  function saveTrackedBounty(entry) {
    state.trackedBounties = [
      entry,
      ...state.trackedBounties.filter(
        (b) => !(b.chainKey === entry.chainKey && Number(b.onChainBountyId) === Number(entry.onChainBountyId))
      ),
    ];
    localStorage.setItem(LS_BOUNTIES_KEY, JSON.stringify(state.trackedBounties));
    renderTrackedBounties();
  }

  function updateChainDisplays() {
    const cfg = PSW.getChainConfig(state.chainKey);
    $('activeChainBadge').textContent = `${cfg.name} (${cfg.chainId})`;
    $('poidhCoreAddr').textContent = shortAddr(cfg.poidhV3);
    $('poidhCoreAddr').title = cfg.poidhV3;
    $('poidhNftAddr').textContent = shortAddr(cfg.poidhNft);
    $('poidhNftAddr').title = cfg.poidhNft;
    updateFundingSummary();
    refreshOperatorBalance();
  }

  function updateFundingSummary() {
    const cfg = PSW.getChainConfig(state.chainKey);
    const amountEth = Math.max(0, parseFloat($('bountyAmountInput').value || '0') || 0);
    const needsSleeve = state.walletMode ? state.walletMode.requiresOperatorSleeve : true;
    const bufferEth = needsSleeve ? parseFloat(cfg.defaultGasBufferEth) : 0;
    const totalEth = amountEth + bufferEth;

    $('summaryRewardEth').textContent = `${amountEth.toFixed(5).replace(/0+$/, '').replace(/\.$/, '')} ETH`;
    $('summaryGasBufferEth').textContent = needsSleeve ? `${cfg.defaultGasBufferEth} ETH` : '0 ETH (Native Direct)';
    $('summaryTotalEth').textContent = `${totalEth.toFixed(5).replace(/0+$/, '').replace(/\.$/, '')} ETH`;
    $('summaryFinalOwner').textContent = state.walletAddress ? shortAddr(state.walletAddress) : 'Connect smart wallet';

    const hasTitle = Boolean(($('bountyTitleInput').value || '').trim());
    const hasWallet = Boolean(state.walletAddress);
    const canLiveSign = hasWallet && (state.walletSource === 'safe_iframe' || state.walletSource === 'eip1193');

    $('launchBountyBtn').disabled = !(hasTitle && canLiveSign && amountEth > 0);
    $('exportSafeBatchBtn').disabled = !(hasTitle && hasWallet && amountEth > 0);

    if (hasTitle && hasWallet) {
      $('launchModeBadge').className = 'badge badge-green';
      $('launchModeBadge').textContent = needsSleeve
        ? 'Ready (Non-Custodial Sleeve)'
        : state.walletMode && state.walletMode.kind === 'eip7702'
          ? 'Ready (EIP-7702 Native)'
          : 'Ready (Direct EOA)';
    } else {
      $('launchModeBadge').className = 'badge badge-blue';
      $('launchModeBadge').textContent = !hasTitle ? 'Load a draft first' : 'Connect smart wallet';
    }
  }

  async function refreshOperatorBalance() {
    const addr = state.operatorWallet
      ? state.operatorWallet.address
      : state.vaultJson
        ? state.vaultJson.address
        : null;
    if (!addr) {
      $('operatorAddrVal').textContent = 'Not initialized yet';
      $('operatorBalVal').textContent = '—';
      $('exportVaultBtn').disabled = true;
      $('sweepEthBtn').disabled = true;
      return;
    }
    $('operatorAddrVal').textContent = addr;
    $('exportVaultBtn').disabled = !state.vaultJson;
    $('sweepEthBtn').disabled = !(state.operatorWallet && state.walletAddress);
    try {
      const { provider } = await PSW.getReadProvider(state.chainKey);
      const bal = await provider.getBalance(addr);
      $('operatorBalVal').textContent = `${ethers.formatEther(bal)} ETH`;
    } catch (_) {
      $('operatorBalVal').textContent = 'RPC unavailable';
    }
  }

  // ---- Draft Loader ----
  async function handleLoadDraft(rawInput) {
    const badge = $('draftStatusBadge');
    badge.className = 'badge badge-amber';
    badge.textContent = 'Fetching IPFS...';
    try {
      const draft = await PSW.fetchDraft(rawInput);
      state.draft = draft;
      state.chainKey = draft.chainKey || 'base';

      $('draftInput').value = draft.draftUrl;
      $('chainSelect').value = state.chainKey;
      $('bountyTypeSelect').value = draft.isOpenBounty ? 'open' : 'solo';
      $('bountyAmountInput').value = draft.amount || '0.004';
      $('bountyTitleInput').value = draft.title;
      $('bountyDescInput').value = draft.description;

      $('draftPreviewBox').style.display = 'block';
      $('draftGatewayBadge').textContent = `Verified IPFS Draft`;
      $('draftCidText').textContent = draft.cid.slice(0, 18) + '…';
      $('draftTitlePreview').textContent = draft.title;
      $('draftDescPreview').textContent = draft.description;

      badge.className = 'badge badge-green';
      badge.textContent = 'Draft Loaded';
      updateChainDisplays();
    } catch (err) {
      badge.className = 'badge badge-red';
      badge.textContent = 'Load Failed';
      appendLog('createTxLog', `ERROR loading draft: ${err.message}`);
    }
  }

  // ---- Wallet Connection & Bytecode Inspection ----
  async function applyConnectedWallet(address, source, eip1193Provider) {
    state.walletAddress = ethers.getAddress(address);
    state.walletSource = source;
    state.eip1193Provider = eip1193Provider || null;

    $('topConnectBtn').textContent = shortAddr(state.walletAddress);
    $('walletKindBadge').className = 'badge badge-amber';
    $('walletKindBadge').textContent = 'Inspecting bytecode...';
    $('walletInfoPanel').style.display = 'block';
    $('walletAddrVal').textContent = state.walletAddress;

    try {
      const { provider } = await PSW.getReadProvider(state.chainKey);
      const mode = await PSW.detectWalletMode(provider, state.walletAddress);
      state.walletMode = mode;

      $('walletCodeVal').textContent =
        mode.kind === 'eip7702'
          ? `EIP-7702 Delegation (23 bytes -> ${shortAddr(mode.delegateAddress)})`
          : mode.kind === 'smart_contract'
            ? `Smart Contract (${mode.byteLength} bytes)`
            : '0 bytes (EOA)';

      $('walletStrategyVal').textContent = mode.requiresOperatorSleeve
        ? 'Non-Custodial Operator Sleeve + Auto NFT Delivery'
        : mode.kind === 'eip7702'
          ? 'EIP-7702 Native Direct Call (Zero Intermediary)'
          : 'Direct EOA Call';

      const callout = $('walletModeCallout');
      callout.className =
        mode.kind === 'smart_contract'
          ? 'callout callout-amber'
          : 'callout callout-green';
      callout.textContent = mode.explanation;

      $('walletKindBadge').className =
        mode.kind === 'smart_contract'
          ? 'badge badge-green'
          : mode.kind === 'eip7702'
            ? 'badge badge-green'
            : 'badge badge-blue';
      $('walletKindBadge').textContent =
        source === 'safe_iframe' ? `Safe App · ${mode.label}` : mode.label;

      if (mode.requiresOperatorSleeve) {
        $('vaultDrawer').open = true;
      }
    } catch (err) {
      $('walletKindBadge').className = 'badge badge-red';
      $('walletKindBadge').textContent = 'RPC inspection failed';
      $('walletModeCallout').className = 'callout callout-red';
      $('walletModeCallout').textContent = err.message;
    }

    updateFundingSummary();
    refreshOperatorBalance();
  }

  async function connectWalletAuto() {
    // 1. Try Safe Apps iframe first
    if (state.safeBridge.isInIframe()) {
      try {
        const info = await state.safeBridge.getSafeInfo();
        if (info && info.safeAddress) {
          const chain = PSW.getChainById(info.chainId);
          if (chain) {
            state.chainKey = chain.key;
            $('chainSelect').value = chain.key;
          }
          await applyConnectedWallet(info.safeAddress, 'safe_iframe', null);
          return;
        }
      } catch (_) {
        // fall through to EIP-1193
      }
    }

    // 2. Try EIP-1193 injected smart wallet (Coinbase Smart Wallet, Ambire, Safe WC, MetaMask, Rabby)
    if (window.ethereum) {
      try {
        const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
        if (!accounts || !accounts.length) throw new Error('No account returned by wallet.');
        await applyConnectedWallet(accounts[0], 'eip1193', window.ethereum);
        return;
      } catch (err) {
        appendLog('createTxLog', `Wallet connection error: ${err.message}`);
        return;
      }
    }

    // 3. No injected wallet -> open Inspect / Safe Transaction Builder Mode cleanly
    $('safeInspectRow').style.display = 'block';
    appendLog(
      'createTxLog',
      'No injected browser wallet detected. Opened Inspect / Safe Transaction Builder Mode — paste any Safe, ERC-4337, or EIP-7702 address to inspect bytecode and generate a Safe Tx Builder batch.'
    );
  }

  // ---- Operator Vault ----
  async function handleInitVault() {
    const pass = ($('vaultPassInput').value || '').trim();
    if (pass.length < 4) {
      appendLog('createTxLog', 'Enter a vault passphrase (at least 4 characters) to encrypt/unlock your local Operator EOA.');
      return;
    }
    try {
      if (state.vaultJson) {
        state.operatorWallet = await PSW.decryptPrivateKey(state.vaultJson, pass);
        appendLog('createTxLog', `Unlocked local Operator Vault: ${state.operatorWallet.address}`);
      } else {
        const fresh = ethers.Wallet.createRandom();
        const encrypted = await PSW.encryptPrivateKey(fresh.privateKey, pass, fresh.address);
        localStorage.setItem(LS_VAULT_KEY, JSON.stringify(encrypted));
        state.vaultJson = encrypted;
        state.operatorWallet = fresh;
        appendLog('createTxLog', `Created AES-256-GCM Operator Vault: ${fresh.address} (export JSON backup recommended!)`);
      }
      await refreshOperatorBalance();
    } catch (err) {
      appendLog('createTxLog', `Vault unlock error: ${err.message}`);
    }
  }

  function handleExportVault() {
    if (!state.vaultJson) return;
    const blob = new Blob([JSON.stringify(state.vaultJson, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `poidh-operator-vault-${state.vaultJson.address.slice(0, 10)}.json`;
    a.click();
  }

  async function ensureOperatorReady() {
    if (state.operatorWallet) return state.operatorWallet;
    if (state.vaultJson) {
      $('vaultDrawer').open = true;
      throw new Error('Unlock your existing Operator Vault with your passphrase first.');
    }
    // Auto-create an ephemeral session vault if user wants invisible UX
    const ephemeralPass = `ephemeral-${crypto.randomUUID()}`;
    const fresh = ethers.Wallet.createRandom();
    const encrypted = await PSW.encryptPrivateKey(fresh.privateKey, ephemeralPass, fresh.address);
    state.vaultJson = encrypted;
    state.operatorWallet = fresh;
    await refreshOperatorBalance();
    appendLog('createTxLog', `Initialized ephemeral session Operator EOA: ${fresh.address}`);
    return fresh;
  }

  // ---- Launch Bounty ----
  async function handleLaunchBounty() {
    const cfg = PSW.getChainConfig(state.chainKey);
    const title = ($('bountyTitleInput').value || '').trim();
    const description = ($('bountyDescInput').value || '').trim();
    const isOpenBounty = $('bountyTypeSelect').value === 'open';
    const amountWei = ethers.parseEther($('bountyAmountInput').value || '0');
    const needsSleeve = state.walletMode ? state.walletMode.requiresOperatorSleeve : true;

    try {
      if (!needsSleeve && state.walletSource === 'eip1193') {
        // Direct native call (EIP-7702 or EOA)
        appendLog('createTxLog', `Submitting direct ${isOpenBounty ? 'createOpenBounty' : 'createSoloBounty'} on ${cfg.name}...`);
        const browserProvider = new ethers.BrowserProvider(state.eip1193Provider);
        const signer = await browserProvider.getSigner();
        const res = await PSW.createBountyFromOperator({
          operatorSigner: signer,
          poidhAddress: cfg.poidhV3,
          title,
          description,
          amountWei,
          isOpenBounty,
        });
        appendLog('createTxLog', `SUCCESS! Bounty #${res.onChainBountyId} created (tx ${res.txHash})`);
        saveTrackedBounty({
          chainKey: cfg.key,
          onChainBountyId: res.onChainBountyId,
          title,
          amountEth: ethers.formatEther(amountWei),
          isOpenBounty,
          smartWalletAddress: state.walletAddress,
          operatorAddress: state.walletAddress,
          createTxHash: res.txHash,
          createdAt: new Date().toISOString(),
        });
        return;
      }

      // Smart Contract Wallet -> Non-Custodial Operator Sleeve Flow
      const opWallet = await ensureOperatorReady();
      const bufferWei = ethers.parseEther(cfg.defaultGasBufferEth);
      const totalWei = amountWei + bufferWei;

      appendLog('createTxLog', `Step 1/2: Requesting ${ethers.formatEther(totalWei)} ETH funding from Smart Wallet -> Operator ${opWallet.address}...`);

      if (state.walletSource === 'safe_iframe') {
        const safeRes = await state.safeBridge.sendTransactions([
          { to: opWallet.address, value: totalWei.toString(), data: '0x' },
        ]);
        appendLog('createTxLog', `Safe transaction proposed (safeTxHash: ${safeRes && safeRes.safeTxHash ? safeRes.safeTxHash : 'submitted'}). Waiting for on-chain funding...`);
      } else if (state.walletSource === 'eip1193') {
        const browserProvider = new ethers.BrowserProvider(state.eip1193Provider);
        const signer = await browserProvider.getSigner();
        const fundTx = await signer.sendTransaction({ to: opWallet.address, value: totalWei });
        appendLog('createTxLog', `Smart Wallet funding tx sent: ${fundTx.hash}. Waiting for confirmation...`);
        await fundTx.wait();
      } else {
        throw new Error('Use "Download Safe Tx Builder JSON" to fund the Operator EOA from Safe.');
      }

      // Wait until Operator EOA has the funded balance on RPC
      const { provider } = await PSW.getReadProvider(cfg.key);
      for (let i = 0; i < 45; i++) {
        const bal = await provider.getBalance(opWallet.address);
        if (bal >= amountWei) break;
        await new Promise((r) => setTimeout(r, 2000));
      }

      appendLog('createTxLog', `Step 2/2: Operator EOA executing ${isOpenBounty ? 'createOpenBounty' : 'createSoloBounty'} on PoidhV3 (${cfg.poidhV3})...`);
      const opSigner = opWallet.connect(provider);
      const created = await PSW.createBountyFromOperator({
        operatorSigner: opSigner,
        poidhAddress: cfg.poidhV3,
        title,
        description,
        amountWei,
        isOpenBounty,
      });

      appendLog('createTxLog', `SUCCESS! On-chain Bounty #${created.onChainBountyId} created! Tx: ${created.txHash}`);
      saveTrackedBounty({
        chainKey: cfg.key,
        onChainBountyId: created.onChainBountyId,
        title,
        amountEth: ethers.formatEther(amountWei),
        isOpenBounty,
        smartWalletAddress: state.walletAddress,
        operatorAddress: opWallet.address,
        createTxHash: created.txHash,
        createdAt: new Date().toISOString(),
      });
      await refreshOperatorBalance();
    } catch (err) {
      appendLog('createTxLog', `ERROR: ${err.message}`);
    }
  }

  async function handleExportSafeBatch() {
    try {
      const cfg = PSW.getChainConfig(state.chainKey);
      const opWallet = await ensureOperatorReady();
      const amountWei = ethers.parseEther($('bountyAmountInput').value || '0');
      const totalWei = amountWei + ethers.parseEther(cfg.defaultGasBufferEth);
      const json = PSW.buildSafeTxBuilderJson({
        chainId: cfg.chainId,
        safeAddress: state.walletAddress,
        operatorAddress: opWallet.address,
        totalEthWei: totalWei,
        bountyTitle: $('bountyTitleInput').value,
      });
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `safe-tx-builder-poidh-${cfg.key}.json`;
      a.click();
      appendLog('createTxLog', `Downloaded Safe Transaction Builder JSON for ${ethers.formatEther(totalWei)} ETH -> Operator ${opWallet.address}.`);
    } catch (err) {
      appendLog('createTxLog', `ERROR generating Safe JSON: ${err.message}`);
    }
  }

  // ---- Manage Bounties ----
  function renderTrackedBounties() {
    $('trackedCountBadge').textContent = `${state.trackedBounties.length} saved`;
    const list = $('trackedBountiesList');
    if (!state.trackedBounties.length) {
      list.innerHTML = 'Bounties created through this browser appear here automatically for 1-click management, winner confirmation, and NFT delivery.';
      return;
    }
    list.innerHTML = state.trackedBounties
      .map(
        (b) => `
      <div class="claim-card" style="margin-top:8px;">
        <div class="claim-head">
          <div class="claim-title">#${b.onChainBountyId} · ${escapeHtml(b.title)}</div>
          <span class="badge badge-blue">${escapeHtml(b.chainKey)} · ${escapeHtml(b.amountEth)} ETH</span>
        </div>
        <div class="mono" style="color:var(--text-dim);margin-top:4px;">Smart Wallet: ${shortAddr(b.smartWalletAddress)}</div>
        <div class="claim-actions">
          <button class="btn btn-primary btn-sm" data-inspect-chain="${escapeHtml(b.chainKey)}" data-inspect-id="${b.onChainBountyId}">Open Manager</button>
        </div>
      </div>`
      )
      .join('');

    list.querySelectorAll('button[data-inspect-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('manageChainSelect').value = btn.dataset.inspectChain;
        $('manageBountyIdInput').value = btn.dataset.inspectId;
        handleLoadManagedBounty();
      });
    });
  }

  async function handleLoadManagedBounty() {
    const chainKey = $('manageChainSelect').value;
    const bountyId = Number($('manageBountyIdInput').value);
    const cfg = PSW.getChainConfig(chainKey);
    const badge = $('manageStatusBadge');
    badge.className = 'badge badge-amber';
    badge.textContent = 'Reading PoidhV3...';

    try {
      const { provider } = await PSW.getReadProvider(chainKey);
      const b = await PSW.readBountyOnChain(provider, cfg.poidhV3, cfg.poidhNft, bountyId);
      state.currentManagedBounty = { chainKey, cfg, data: b };

      $('managedBountyBox').style.display = 'block';
      $('mbTitle').textContent = `#${b.id} — ${b.name || '(Untitled)'}`;
      $('mbIssuer').textContent = b.issuer;
      $('mbAmountType').textContent = `${b.amountEth} ETH · ${b.isOpenBounty ? 'Open / Multiplayer' : 'Solo'}`;
      $('mbStatus').textContent = b.isResolved
        ? `Resolved · Winner Claim #${b.winningClaimId} · NFT Owner: ${shortAddr(b.winningNftOwner)}`
        : b.votingClaimId > 0
          ? `Voting on Claim #${b.votingClaimId} (Yes: ${b.votingTracker.yes} ETH)`
          : `Active · ${b.claims.length} claim(s)`;

      const canOperate =
        state.operatorWallet &&
        b.issuer.toLowerCase() === state.operatorWallet.address.toLowerCase();

      const ctrlBar = $('mbControlBar');
      ctrlBar.innerHTML = '';
      if (!b.isResolved && canOperate) {
        if (b.isOpenBounty && b.votingClaimId > 0) {
          const resolveBtn = document.createElement('button');
          resolveBtn.className = 'btn btn-success btn-sm';
          resolveBtn.textContent = `Resolve Vote & Deliver NFT #${b.votingClaimId} to Smart Wallet`;
          resolveBtn.onclick = () => handleResolveOpenVote(b.id, b.votingClaimId);
          ctrlBar.appendChild(resolveBtn);
        }
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn btn-danger btn-sm';
        cancelBtn.textContent = 'Cancel Bounty & Refund Smart Wallet';
        cancelBtn.onclick = () => handleCancelBounty(b.id, b.isOpenBounty);
        ctrlBar.appendChild(cancelBtn);
      }

      const claimsEl = $('mbClaimsList');
      if (!b.claims.length) {
        claimsEl.innerHTML = '<div class="callout">No claims submitted on-chain for this bounty yet.</div>';
      } else {
        claimsEl.innerHTML = b.claims
          .map(
            (c) => `
          <div class="claim-card">
            <div class="claim-head">
              <div>
                <div class="claim-title">Claim #${c.id} — ${escapeHtml(c.name)}</div>
                <div class="mono" style="color:var(--text-dim);">Claimant: ${shortAddr(c.issuer)} · NFT Owner: ${shortAddr(c.nftOwner)}</div>
              </div>
              <span class="badge ${c.accepted ? 'badge-green' : 'badge-blue'}">${c.accepted ? 'Accepted Winner' : 'Submitted'}</span>
            </div>
            <p style="margin:8px 0 0;font-size:0.84rem;color:var(--text-muted);">${escapeHtml(c.description.slice(0, 260))}${c.description.length > 260 ? '…' : ''}</p>
            ${
              !b.isResolved && canOperate
                ? `<div class="claim-actions">
                     <button class="btn btn-success btn-sm" data-accept-claim="${c.id}">
                       ${b.isOpenBounty ? 'Submit Claim for Vote' : 'Confirm Winner & Deliver NFT to Smart Wallet'}
                     </button>
                   </div>`
                : ''
            }
          </div>`
          )
          .join('');

        claimsEl.querySelectorAll('button[data-accept-claim]').forEach((btn) => {
          btn.addEventListener('click', () => handleConfirmWinner(b.id, Number(btn.dataset.acceptClaim), b.isOpenBounty));
        });
      }

      badge.className = 'badge badge-green';
      badge.textContent = `Loaded #${b.id}`;
    } catch (err) {
      badge.className = 'badge badge-red';
      badge.textContent = 'Read Failed';
      appendLog('manageTxLog', `ERROR reading bounty #${bountyId}: ${err.message}`);
    }
  }

  async function handleConfirmWinner(bountyId, claimId, isOpenBounty) {
    if (!state.operatorWallet || !state.walletAddress) {
      appendLog('manageTxLog', 'Connect your smart wallet and unlock your Operator Vault first.');
      return;
    }
    const { cfg } = state.currentManagedBounty;
    try {
      const { provider } = await PSW.getReadProvider(cfg.key);
      const opSigner = state.operatorWallet.connect(provider);
      if (isOpenBounty) {
        appendLog('manageTxLog', `Submitting Claim #${claimId} for vote on Open Bounty #${bountyId}...`);
        const r = await PSW.submitOpenWinnerForVote({ operatorSigner: opSigner, poidhAddress: cfg.poidhV3, bountyId, claimId });
        appendLog('manageTxLog', `Vote started! Tx: ${r.txHash}`);
      } else {
        appendLog('manageTxLog', `Accepting Claim #${claimId}, transferring PoidhClaimNFT -> ${state.walletAddress}, and sweeping leftover ETH...`);
        const r = await PSW.acceptSoloWinnerAndDeliver({
          operatorSigner: opSigner,
          poidhAddress: cfg.poidhV3,
          fallbackNftAddress: cfg.poidhNft,
          bountyId,
          claimId,
          smartWalletAddress: state.walletAddress,
        });
        appendLog('manageTxLog', `DONE! acceptTx=${r.acceptTxHash} | nftTransferTx=${r.nftTransferTxHash} | finalNftOwner=${r.finalNftOwner} | swept=${ethers.formatEther(r.sweptWei)} ETH`);
      }
      await handleLoadManagedBounty();
      await refreshOperatorBalance();
    } catch (err) {
      appendLog('manageTxLog', `ERROR: ${err.message}`);
    }
  }

  async function handleResolveOpenVote(bountyId, claimId) {
    const { cfg } = state.currentManagedBounty;
    try {
      const { provider } = await PSW.getReadProvider(cfg.key);
      const opSigner = state.operatorWallet.connect(provider);
      appendLog('manageTxLog', `Resolving vote on Open Bounty #${bountyId} and delivering NFT #${claimId} -> ${state.walletAddress}...`);
      const r = await PSW.resolveOpenVoteAndDeliver({
        operatorSigner: opSigner,
        poidhAddress: cfg.poidhV3,
        fallbackNftAddress: cfg.poidhNft,
        bountyId,
        claimId,
        smartWalletAddress: state.walletAddress,
      });
      appendLog('manageTxLog', `RESOLVED! resolveTx=${r.resolveTxHash} | nftTransferTx=${r.nftTransferTxHash} | finalOwner=${r.finalNftOwner}`);
      await handleLoadManagedBounty();
    } catch (err) {
      appendLog('manageTxLog', `ERROR: ${err.message}`);
    }
  }

  async function handleCancelBounty(bountyId, isOpenBounty) {
    const { cfg } = state.currentManagedBounty;
    try {
      const { provider } = await PSW.getReadProvider(cfg.key);
      const opSigner = state.operatorWallet.connect(provider);
      appendLog('manageTxLog', `Canceling Bounty #${bountyId} and refunding Smart Wallet ${state.walletAddress}...`);
      const r = await PSW.cancelBountyAndSweep({
        operatorSigner: opSigner,
        poidhAddress: cfg.poidhV3,
        bountyId,
        isOpenBounty,
        smartWalletAddress: state.walletAddress,
      });
      appendLog('manageTxLog', `CANCELED & REFUNDED! cancelTx=${r.cancelTxHash} | sweepTx=${r.sweepTxHash} | refunded=${ethers.formatEther(r.sweptWei)} ETH`);
      await handleLoadManagedBounty();
    } catch (err) {
      appendLog('manageTxLog', `ERROR: ${err.message}`);
    }
  }

  async function handleManualSweep() {
    if (!state.operatorWallet || !state.walletAddress) return;
    try {
      const { provider } = await PSW.getReadProvider(state.chainKey);
      const opSigner = state.operatorWallet.connect(provider);
      const r = await PSW.sweepOperatorEth({ operatorSigner: opSigner, smartWalletAddress: state.walletAddress });
      appendLog('createTxLog', r.skipped ? 'No excess ETH above gas cost to sweep.' : `Swept ${ethers.formatEther(r.sweptWei)} ETH -> ${state.walletAddress} (tx ${r.txHash})`);
      await refreshOperatorBalance();
    } catch (err) {
      appendLog('createTxLog', `Sweep error: ${err.message}`);
    }
  }

  async function handleRecoveryNft() {
    const tokenId = Number($('recoveryNftIdInput').value);
    if (!tokenId || !state.operatorWallet || !state.walletAddress) {
      appendLog('manageTxLog', 'Enter token ID, connect smart wallet, and unlock Operator Vault first.');
      return;
    }
    try {
      const cfg = PSW.getChainConfig($('manageChainSelect').value);
      const { provider } = await PSW.getReadProvider(cfg.key);
      const opSigner = state.operatorWallet.connect(provider);
      const nft = new ethers.Contract(cfg.poidhNft, PSW.POIDH_NFT_ABI, opSigner);
      const tx = await nft.transferFrom(opSigner.address, state.walletAddress, BigInt(tokenId));
      const rc = await tx.wait();
      appendLog('manageTxLog', `Delivered PoidhClaimNFT #${tokenId} -> ${state.walletAddress} (tx ${rc.hash})`);
    } catch (err) {
      appendLog('manageTxLog', `NFT recovery error: ${err.message}`);
    }
  }

  // ---- E2E Base Fork Proof Loader ----
  async function loadE2eProof() {
    const container = $('e2eProofContainer');
    try {
      const res = await fetch('./tests/e2e_base_fork_evidence.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ev = await res.json();
      container.innerHTML = `
        <table class="proof-table">
          <thead>
            <tr><th>Verification Step</th><th>On-Chain Evidence (Base Mainnet Fork #${ev.forkBlockNumber})</th><th>Result</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Real IPFS Draft Resolution</td>
              <td class="mono">${escapeHtml(ev.draftCid.slice(0, 24))}… ("${escapeHtml(ev.draftTitle)}", ${ev.draftAmountEth} ETH)</td>
              <td><span class="badge badge-green">PASS</span></td>
            </tr>
            <tr>
              <td>Smart Contract Wallet Deployment</td>
              <td class="mono">${shortAddr(ev.smartWalletAddress)} (${ev.smartWalletByteLength} bytes, no IERC721Receiver)</td>
              <td><span class="badge badge-green">PASS</span></td>
            </tr>
            <tr>
              <td>Direct Smart Wallet &#8594; PoidhV3</td>
              <td class="mono">Reverted with ${escapeHtml(ev.directCallRevertSelector)} (${escapeHtml(ev.directCallRevertName)})</td>
              <td><span class="badge badge-red">REVERT CONFIRMED</span></td>
            </tr>
            <tr>
              <td>Solo Bounty Lifecycle (#${ev.soloLifecycle.bountyId})</td>
              <td class="mono">Accept tx ${ev.soloLifecycle.acceptTxHash.slice(0, 14)}… &#8594; NFT #${ev.soloLifecycle.claimId} ownerOf = ${shortAddr(ev.soloLifecycle.finalNftOwner)} · Swept ${Number(ev.soloLifecycle.sweptEth).toFixed(5)} ETH</td>
              <td><span class="badge badge-green">NFT IN SMART WALLET</span></td>
            </tr>
            <tr>
              <td>Open / Multiplayer Lifecycle (#${ev.openLifecycle.bountyId})</td>
              <td class="mono">Vote + Resolve tx ${ev.openLifecycle.resolveVoteTxHash.slice(0, 14)}… &#8594; NFT #${ev.openLifecycle.claimId} ownerOf = ${shortAddr(ev.openLifecycle.finalNftOwner)}</td>
              <td><span class="badge badge-green">NFT IN SMART WALLET</span></td>
            </tr>
            <tr>
              <td>Final Smart Wallet NFT Balance</td>
              <td class="mono">PoidhClaimNFT.balanceOf(${shortAddr(ev.smartWalletAddress)}) == ${ev.finalSmartWalletNftBalance}</td>
              <td><span class="badge badge-green">VERIFIED</span></td>
            </tr>
          </tbody>
        </table>`;
    } catch (_) {
      container.innerHTML = '<div class="callout">Run <span class="mono">npx hardhat run tests/e2e_base_fork.js</span> to generate live Base Mainnet fork proof.</div>';
    }
  }

  // ---- Init ----
  function init() {
    loadLocalState();
    renderTrackedBounties();
    updateChainDisplays();
    loadE2eProof();

    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        $(`tab-${btn.dataset.tab}`).classList.add('active');
      });
    });

    $('loadDraftBtn').addEventListener('click', () => handleLoadDraft($('draftInput').value));
    $('loadExampleDraftBtn').addEventListener('click', () =>
      handleLoadDraft(`https://poidh.xyz/d/${PSW.EXAMPLE_DRAFT_CID}`)
    );

    $('chainSelect').addEventListener('change', (e) => {
      state.chainKey = e.target.value;
      updateChainDisplays();
      if (state.walletAddress) applyConnectedWallet(state.walletAddress, state.walletSource, state.eip1193Provider);
    });
    $('bountyAmountInput').addEventListener('input', updateFundingSummary);
    $('bountyTitleInput').addEventListener('input', updateFundingSummary);

    $('topConnectBtn').addEventListener('click', connectWalletAuto);
    $('connectWalletBtn').addEventListener('click', connectWalletAuto);
    $('inspectSafeBtn').addEventListener('click', () => {
      $('safeInspectRow').style.display = 'block';
    });
    $('applyManualWalletBtn').addEventListener('click', () => {
      const addr = ($('manualSmartWalletInput').value || '').trim();
      if (!ethers.isAddress(addr)) {
        appendLog('createTxLog', 'Enter a valid 0x Ethereum address to inspect.');
        return;
      }
      applyConnectedWallet(addr, 'manual_inspect', null);
    });

    $('initVaultBtn').addEventListener('click', handleInitVault);
    $('exportVaultBtn').addEventListener('click', handleExportVault);
    $('sweepEthBtn').addEventListener('click', handleManualSweep);
    $('launchBountyBtn').addEventListener('click', handleLaunchBounty);
    $('exportSafeBatchBtn').addEventListener('click', handleExportSafeBatch);

    $('loadBountyBtn').addEventListener('click', handleLoadManagedBounty);
    $('inspect622Btn').addEventListener('click', () => {
      $('manageChainSelect').value = 'base';
      $('manageBountyIdInput').value = '622';
      handleLoadManagedBounty();
    });
    $('inspect620Btn').addEventListener('click', () => {
      $('manageChainSelect').value = 'base';
      $('manageBountyIdInput').value = '620';
      handleLoadManagedBounty();
    });
    $('recoveryNftBtn').addEventListener('click', handleRecoveryNft);

    // Auto-load the official #1608 example draft on initial visit so the interface is immediately alive
    handleLoadDraft(`https://poidh.xyz/d/${PSW.EXAMPLE_DRAFT_CID}`);

    // Auto-detect Safe Apps iframe if embedded inside app.safe.global
    if (state.safeBridge.isInIframe()) {
      connectWalletAuto();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
