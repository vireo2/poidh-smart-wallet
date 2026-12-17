/**
 * poidh-smart-wallet.js — Zero-backend, non-custodial Smart Wallet Compatibility Layer for POIDH V3
 * Supports Base (8453), Arbitrum (42161), and Ethereum Mainnet (1).
 * Works in browsers (with vendor/ethers.umd.min.js) and Node.js (CommonJS).
 * MIT License — Vireo (https://github.com/vireo2/poidh-smart-wallet)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('ethers'));
  } else {
    root.PoidhSmartWallet = factory(root.ethers);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ethers) {
  'use strict';

  const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
  const CONTRACTS_CANNOT_CREATE_SELECTOR = '0x4b087ad8'; // ContractsCannotCreateBounties()

  const POIDH_CHAINS = {
    base: {
      key: 'base',
      name: 'Base',
      chainId: 8453,
      chainIdHex: '0x2105',
      currency: 'ETH',
      poidhV3: '0x5555Fa783936C260f77385b4E153B9725feF1719',
      poidhNft: '0x27E117Cc9A8DA363442e7Bd0618939E3EEEACF6A',
      defaultGasBufferEth: '0.00025',
      explorer: 'https://basescan.org',
      poidhUrlPrefix: 'https://poidh.xyz/base/bounty',
      rpcs: [
        'https://mainnet.base.org',
        'https://base-rpc.publicnode.com',
      ],
    },
    arbitrum: {
      key: 'arbitrum',
      name: 'Arbitrum One',
      chainId: 42161,
      chainIdHex: '0xa4b1',
      currency: 'ETH',
      poidhV3: '0x5555Fa783936C260f77385b4E153B9725feF1719',
      poidhNft: '0x27E117Cc9A8DA363442e7Bd0618939E3EEEACF6A',
      defaultGasBufferEth: '0.00025',
      explorer: 'https://arbiscan.io',
      poidhUrlPrefix: 'https://poidh.xyz/arbitrum/bounty',
      rpcs: [
        'https://arb1.arbitrum.io/rpc',
        'https://arbitrum-one-rpc.publicnode.com',
      ],
    },
    mainnet: {
      key: 'mainnet',
      name: 'Ethereum Mainnet',
      chainId: 1,
      chainIdHex: '0x1',
      currency: 'ETH',
      poidhV3: '0xE731dFadBFf20542E10D09D26Fc71445C70d4232',
      poidhNft: '0x9c5f45d5e1382e4058d334d93c6c01442012a4d9',
      defaultGasBufferEth: '0.0035',
      explorer: 'https://etherscan.io',
      poidhUrlPrefix: 'https://poidh.xyz/mainnet/bounty',
      rpcs: [
        'https://ethereum-rpc.publicnode.com',
        'https://eth.drpc.org',
      ],
    },
  };

  const POIDH_V3_ABI = [
    'error ContractsCannotCreateBounties()',
    'function poidhNft() view returns (address)',
    'function bountyCounter() view returns (uint256)',
    'function claimCounter() view returns (uint256)',
    'function createSoloBounty(string name, string description) payable',
    'function createOpenBounty(string name, string description) payable',
    'function createClaim(uint256 bountyId, string name, string uri, string description)',
    'function acceptClaim(uint256 bountyId, uint256 claimId)',
    'function submitClaimForVote(uint256 bountyId, uint256 claimId)',
    'function voteClaim(uint256 bountyId, bool vote)',
    'function resolveVote(uint256 bountyId)',
    'function cancelSoloBounty(uint256 bountyId)',
    'function cancelOpenBounty(uint256 bountyId)',
    'function joinOpenBounty(uint256 bountyId) payable',
    'function withdrawFromOpenBounty(uint256 bountyId)',
    'function bounties(uint256) view returns (uint256 id, address issuer, string name, string description, uint256 amount, address claimer, uint256 createdAt, uint256 claimId)',
    'function claims(uint256) view returns (uint256 id, address issuer, uint256 bountyId, address bountyIssuer, string name, string description, uint256 createdAt, bool accepted)',
    'function getClaimsByBountyId(uint256 bountyId, uint256 offset) view returns (tuple(uint256 id, address issuer, uint256 bountyId, address bountyIssuer, string name, string description, uint256 createdAt, bool accepted)[])',
    'function getParticipants(uint256 bountyId) view returns (address[], uint256[])',
    'function bountyCurrentVotingClaim(uint256 bountyId) view returns (uint256)',
    'function bountyVotingTracker(uint256 bountyId) view returns (uint256 yes, uint256 no, uint256 deadline)',
    'event BountyCreated(uint256 indexed id, address indexed issuer, string name, string description, uint256 amount, uint256 createdAt)',
    'event ClaimCreated(uint256 indexed id, address indexed issuer, uint256 indexed bountyId, address bountyIssuer, string name, string description, uint256 createdAt)',
    'event ClaimAccepted(uint256 indexed bountyId, uint256 indexed claimId, address indexed claimIssuer, address bountyIssuer, uint256 fee)',
  ];

  const POIDH_NFT_ABI = [
    'function ownerOf(uint256 tokenId) view returns (address)',
    'function tokenURI(uint256 tokenId) view returns (string)',
    'function transferFrom(address from, address to, uint256 tokenId)',
    'function approve(address to, uint256 tokenId)',
    'function balanceOf(address owner) view returns (uint256)',
  ];

  const IPFS_GATEWAYS = [
    (cid) => `https://gateway.pinata.cloud/ipfs/${cid}`,
    (cid) => `https://ipfs.filebase.io/ipfs/${cid}`,
    (cid) => `https://nftstorage.link/ipfs/${cid}`,
  ];

  const EXAMPLE_DRAFT_CID = 'bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm';

  function getChainById(chainId) {
    const id = Number(chainId);
    return Object.values(POIDH_CHAINS).find((c) => c.chainId === id) || null;
  }

  function getChainConfig(chainKey) {
    const key = String(chainKey || 'base').toLowerCase();
    if (key === 'ethereum' || key === 'eth' || key === '1') return POIDH_CHAINS.mainnet;
    if (key === '42161' || key === 'arb') return POIDH_CHAINS.arbitrum;
    if (key === '8453') return POIDH_CHAINS.base;
    return POIDH_CHAINS[key] || POIDH_CHAINS.base;
  }

  function parseDraftInput(rawInput) {
    const s = String(rawInput || '').trim();
    if (!s) throw new Error('Paste a poidh draft URL (e.g. https://poidh.xyz/d/bafk...) or IPFS CID.');

    const urlMatch = s.match(/poidh\.xyz\/d\/([a-zA-Z0-9]+)/i);
    if (urlMatch) return { cid: urlMatch[1], draftUrl: `https://poidh.xyz/d/${urlMatch[1]}` };

    const ipfsMatch = s.match(/^(?:ipfs:\/\/|\/ipfs\/|https?:\/\/[^/]+\/ipfs\/)([a-zA-Z0-9]+)/i);
    if (ipfsMatch) return { cid: ipfsMatch[1], draftUrl: `https://poidh.xyz/d/${ipfsMatch[1]}` };

    const cidMatch = s.match(/^((?:bafk|bafy|Qm)[a-zA-Z0-9]{20,})$/);
    if (cidMatch) return { cid: cidMatch[1], draftUrl: `https://poidh.xyz/d/${cidMatch[1]}` };

    throw new Error('Could not recognize a poidh draft URL or IPFS CID.');
  }

  async function fetchDraft(rawInput, fetchImpl) {
    const fn = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    if (!fn) throw new Error('fetch is unavailable in this environment.');
    const { cid, draftUrl } = parseDraftInput(rawInput);

    let lastErr = null;
    for (const buildUrl of IPFS_GATEWAYS) {
      const gatewayUrl = buildUrl(cid);
      try {
        const res = await fn(gatewayUrl, { headers: { Accept: 'application/json' } });
        if (!res.ok) {
          lastErr = new Error(`${gatewayUrl} returned HTTP ${res.status}`);
          continue;
        }
        const json = await res.json();
        if (!json || typeof json !== 'object' || !json.title) {
          lastErr = new Error(`Invalid poidh draft JSON from ${gatewayUrl}`);
          continue;
        }
        const chainCfg = getChainConfig(json.chain || 'base');
        return {
          cid,
          draftUrl,
          gatewayUrl,
          type: json.type || 'poidh-bounty-draft',
          version: json.version || 1,
          creator: json.creator || '',
          title: String(json.title || '').trim(),
          description: String(json.description || '').trim(),
          amount: json.amount ? String(json.amount) : '0.005',
          chainKey: chainCfg.key,
          isOpenBounty: json.isOpenBounty !== undefined ? Boolean(json.isOpenBounty) : true,
          album: json.album || '',
          createdAt: json.createdAt || '',
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(`Failed to fetch draft ${cid} from IPFS gateways: ${lastErr ? lastErr.message : 'unknown error'}`);
  }

  async function getReadProvider(chainKey) {
    const cfg = getChainConfig(chainKey);
    for (const rpcUrl of cfg.rpcs) {
      try {
        const provider = new ethers.JsonRpcProvider(rpcUrl, cfg.chainId, { staticNetwork: true });
        await provider.getBlockNumber();
        return { provider, rpcUrl, chain: cfg };
      } catch (_) {
        // try next RPC
      }
    }
    throw new Error(`Unable to reach RPC for ${cfg.name}`);
  }

  /**
   * Inspects on-chain bytecode at `address` to classify wallet type:
   * - eip7702: bytecode starts with 0xef0100 (23 bytes) -> Native direct execution passes msg.sender == tx.origin
   * - smart_contract: non-empty bytecode -> Safe / Coinbase Smart Wallet / ERC-4337 -> uses Non-Custodial Operator Sleeve
   * - eoa: 0x -> Standard EOA
   */
  async function detectWalletMode(provider, address) {
    const checksummed = ethers.getAddress(address);
    const code = await provider.getCode(checksummed);
    const clean = (code || '0x').toLowerCase();
    const byteLength = clean === '0x' ? 0 : (clean.length - 2) / 2;

    if (clean.startsWith('0xef0100') && byteLength === 23) {
      const delegateAddress = ethers.getAddress('0x' + clean.slice(8, 48));
      return {
        address: checksummed,
        kind: 'eip7702',
        label: 'EIP-7702 Delegated Smart EOA',
        byteLength,
        delegateAddress,
        requiresOperatorSleeve: false,
        explanation:
          'This account uses EIP-7702 delegation (0xef0100). Because PoidhV3 checks msg.sender == tx.origin without rejecting delegated code, direct self-originated calls pass ContractsCannotCreateBounties() natively.',
      };
    }

    if (byteLength > 0) {
      return {
        address: checksummed,
        kind: 'smart_contract',
        label: 'Smart Contract Wallet (Safe / ERC-4337)',
        byteLength,
        delegateAddress: null,
        requiresOperatorSleeve: true,
        explanation:
          'Smart contract wallets revert on PoidhV3 createSoloBounty/createOpenBounty with ContractsCannotCreateBounties() (0x4b087ad8) because msg.sender != tx.origin. The client-side Non-Custodial Operator Sleeve bridges creation/management and delivers the winning NFT + residual ETH directly to this smart wallet.',
      };
    }

    return {
      address: checksummed,
      kind: 'eoa',
      label: 'Externally Owned Account (EOA)',
      byteLength: 0,
      delegateAddress: null,
      requiresOperatorSleeve: false,
      explanation:
        'Standard EOA passes msg.sender == tx.origin directly. You can also test the Non-Custodial Operator Sleeve or paste any Safe / ERC-4337 address to inspect compatibility.',
    };
  }

  /**
   * Minimal zero-dependency Safe Apps SDK postMessage bridge.
   * Automatically works when this app is opened inside Safe{Wallet} (app.safe.global).
   */
  function createSafeAppsBridge() {
    let reqCounter = 1;
    const pending = new Map();

    function isInIframe() {
      try {
        return typeof window !== 'undefined' && window.parent && window.parent !== window;
      } catch (_) {
        return false;
      }
    }

    function onMessage(event) {
      const msg = event && event.data;
      if (!msg || typeof msg !== 'object' || !msg.id) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.success === false || msg.error) {
        entry.reject(new Error(msg.error || 'Safe Apps request rejected'));
      } else {
        entry.resolve(msg.data);
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('message', onMessage);
    }

    function request(method, params, timeoutMs = 4500) {
      if (!isInIframe()) {
        return Promise.reject(new Error('Not running inside a Safe Apps iframe.'));
      }
      const id = `poidh-sw-${Date.now()}-${reqCounter++}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Safe Apps bridge timeout for ${method}`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        window.parent.postMessage(
          {
            id,
            method,
            params: params || {},
            env: { sdkVersion: '9.1.0' },
          },
          '*'
        );
      });
    }

    return {
      isInIframe,
      async getSafeInfo() {
        return request('getSafeInfo', {}, 2500);
      },
      async sendTransactions(txs) {
        return request('sendTransactions', { txs }, 120000);
      },
    };
  }

  /**
   * Generates a Safe Transaction Builder JSON batch so any Safe multisig
   * can fund the user's local Operator EOA directly from app.safe.global.
   */
  function buildSafeTxBuilderJson({ chainId, safeAddress, operatorAddress, totalEthWei, bountyTitle }) {
    return {
      version: '1.0',
      chainId: String(chainId),
      createdAt: Date.now(),
      meta: {
        name: `Fund poidh Operator Sleeve: ${bountyTitle || 'Bounty'}`,
        description:
          'Non-custodial funding transfer from Safe to user-owned client-side poidh Bounty Operator EOA. Residual ETH and winning PoidhClaimNFT are automatically returned to the Safe.',
        txBuilderVersion: '1.16.5',
        createdFromSafeAddress: safeAddress || '',
        createdFromOwnerAddress: '',
      },
      transactions: [
        {
          to: ethers.getAddress(operatorAddress),
          value: BigInt(totalEthWei).toString(),
          data: '0x',
          contractMethod: null,
          contractInputsValues: null,
        },
      ],
    };
  }

  // ---- Client-side WebCrypto AES-256-GCM Vault for Operator EOA ----

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveAesKey(passphrase, saltBytes) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto SubtleCrypto is required for vault encryption.');
    const enc = new TextEncoder();
    const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 200000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptPrivateKey(privateKeyHex, passphrase, address) {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase, salt);
    const ciphertext = new Uint8Array(
      await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(privateKeyHex)
      )
    );
    return {
      format: 'poidh-smart-wallet-operator-vault-v1',
      address: ethers.getAddress(address),
      kdf: 'PBKDF2-SHA256-200000',
      cipher: 'AES-256-GCM',
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(ciphertext),
      createdAt: new Date().toISOString(),
    };
  }

  async function decryptPrivateKey(vaultJson, passphrase) {
    const salt = b64ToBytes(vaultJson.salt);
    const iv = b64ToBytes(vaultJson.iv);
    const ciphertext = b64ToBytes(vaultJson.ciphertext);
    const key = await deriveAesKey(passphrase, salt);
    const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const pk = new TextDecoder().decode(plain);
    const wallet = new ethers.Wallet(pk);
    if (vaultJson.address && wallet.address.toLowerCase() !== vaultJson.address.toLowerCase()) {
      throw new Error('Decrypted key does not match vault address.');
    }
    return wallet;
  }

  // ---- Core On-Chain Lifecycle Operations ----

  async function resolveNftAddress(poidhContract, fallbackAddr) {
    try {
      const addr = await poidhContract.poidhNft();
      if (addr && addr !== ZERO_ADDR) return ethers.getAddress(addr);
    } catch (_) {
      // fallback
    }
    return ethers.getAddress(fallbackAddr);
  }

  /**
   * Executes createSoloBounty or createOpenBounty from the Operator EOA (where msg.sender == tx.origin).
   * Returns tx receipt and parsed onChainBountyId.
   */
  async function createBountyFromOperator({
    operatorSigner,
    poidhAddress,
    title,
    description,
    amountWei,
    isOpenBounty,
  }) {
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, operatorSigner);
    const tx = isOpenBounty
      ? await poidh.createOpenBounty(title, description, { value: BigInt(amountWei) })
      : await poidh.createSoloBounty(title, description, { value: BigInt(amountWei) });

    const receipt = await tx.wait();
    let onChainBountyId = null;

    for (const log of receipt.logs) {
      try {
        const parsed = poidh.interface.parseLog(log);
        if (parsed && parsed.name === 'BountyCreated') {
          onChainBountyId = Number(parsed.args.id);
          break;
        }
      } catch (_) {
        // ignore unrelated logs
      }
    }

    if (onChainBountyId === null) {
      const counter = await poidh.bountyCounter();
      onChainBountyId = Number(counter) - 1;
    }

    return { txHash: receipt.hash, blockNumber: receipt.blockNumber, onChainBountyId, receipt };
  }

  async function getFreshNonce(operatorSigner, minNonce = 0) {
    const provider = operatorSigner.provider;
    let n = 0;
    try {
      if (typeof provider.send === 'function') {
        const hex = await provider.send('eth_getTransactionCount', [operatorSigner.address, 'pending']);
        n = Number(BigInt(hex));
      } else {
        n = await provider.getTransactionCount(operatorSigner.address, 'pending');
      }
    } catch (_) {
      n = await provider.getTransactionCount(operatorSigner.address, 'pending');
    }
    return Math.max(n, minNonce);
  }

  /**
   * Sweeps all remaining ETH (minus exact gas cost) from the Operator EOA back to the Smart Wallet.
   */
  async function sweepOperatorEth({ operatorSigner, smartWalletAddress, gasLimit = 50000n, minNonce = 0 }) {
    const provider = operatorSigner.provider;
    const target = ethers.getAddress(smartWalletAddress);
    const balance = await provider.getBalance(operatorSigner.address);
    if (balance === 0n) return { sweptWei: 0n, txHash: null, skipped: true };

    const feeData = await provider.getFeeData();
    const maxFeePerGas = feeData.maxFeePerGas || feeData.gasPrice || ethers.parseUnits('0.1', 'gwei');
    const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas || ethers.parseUnits('0.01', 'gwei');

    // Estimate gas to smart contract wallet (may execute receive()/fallback())
    let estimatedGas = gasLimit;
    try {
      const est = await provider.estimateGas({ from: operatorSigner.address, to: target, value: 1n });
      estimatedGas = est > 21000n ? (est * 125n) / 100n : 21000n;
    } catch (_) {
      estimatedGas = gasLimit;
    }

    // Reserve a small L1 data fee safety cushion on L2s (~20% extra)
    const gasReserve = (estimatedGas * maxFeePerGas * 130n) / 100n;
    if (balance <= gasReserve) {
      return { sweptWei: 0n, txHash: null, skipped: true, remainingDustWei: balance };
    }

    const sendValue = balance - gasReserve;
    const nonce = await getFreshNonce(operatorSigner, minNonce);
    const tx = await operatorSigner.sendTransaction({
      to: target,
      value: sendValue,
      nonce,
      gasLimit: estimatedGas,
      maxFeePerGas,
      maxPriorityFeePerGas,
    });
    const receipt = await tx.wait();
    return { sweptWei: sendValue, txHash: receipt.hash, blockNumber: receipt.blockNumber, skipped: false };
  }

  /**
   * Full Solo Winner Confirmation + Automatic NFT Delivery + Residual ETH Sweep to Smart Wallet.
   */
  async function acceptSoloWinnerAndDeliver({
    operatorSigner,
    poidhAddress,
    fallbackNftAddress,
    bountyId,
    claimId,
    smartWalletAddress,
  }) {
    const target = ethers.getAddress(smartWalletAddress);
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, operatorSigner);
    const nftAddress = await resolveNftAddress(poidh, fallbackNftAddress);
    const nft = new ethers.Contract(nftAddress, POIDH_NFT_ABI, operatorSigner);

    // 1. Accept claim on PoidhV3 (pays claimant & transfers PoidhClaimNFT to operatorSigner)
    const acceptTx = await poidh.acceptClaim(BigInt(bountyId), BigInt(claimId));
    const acceptReceipt = await acceptTx.wait();

    // 2. Verify operator holds the winning NFT, then transfer callback-free to Smart Wallet
    const midOwner = await nft.ownerOf(BigInt(claimId));
    if (midOwner.toLowerCase() !== operatorSigner.address.toLowerCase()) {
      throw new Error(`Expected operator to hold NFT #${claimId}, got ${midOwner}`);
    }

    const transferNonce = await getFreshNonce(operatorSigner, acceptTx.nonce + 1);
    const transferTx = await nft.transferFrom(operatorSigner.address, target, BigInt(claimId), { nonce: transferNonce });
    const transferReceipt = await transferTx.wait();

    const finalNftOwner = await nft.ownerOf(BigInt(claimId));

    // 3. Sweep residual ETH back to Smart Wallet
    const sweep = await sweepOperatorEth({
      operatorSigner,
      smartWalletAddress: target,
      minNonce: transferTx.nonce + 1,
    });

    return {
      acceptTxHash: acceptReceipt.hash,
      nftAddress,
      nftTransferTxHash: transferReceipt.hash,
      finalNftOwner,
      sweepTxHash: sweep.txHash,
      sweptWei: sweep.sweptWei.toString(),
    };
  }

  /**
   * Open/Multiplayer Bounty: submit winning claim for contributor vote.
   */
  async function submitOpenWinnerForVote({ operatorSigner, poidhAddress, bountyId, claimId }) {
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, operatorSigner);
    const tx = await poidh.submitClaimForVote(BigInt(bountyId), BigInt(claimId));
    const receipt = await tx.wait();
    return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
  }

  /**
   * Open/Multiplayer Bounty: resolve vote after voting window, deliver NFT + sweep ETH to Smart Wallet.
   */
  async function resolveOpenVoteAndDeliver({
    operatorSigner,
    poidhAddress,
    fallbackNftAddress,
    bountyId,
    claimId,
    smartWalletAddress,
  }) {
    const target = ethers.getAddress(smartWalletAddress);
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, operatorSigner);
    const nftAddress = await resolveNftAddress(poidh, fallbackNftAddress);
    const nft = new ethers.Contract(nftAddress, POIDH_NFT_ABI, operatorSigner);

    const resolveTx = await poidh.resolveVote(BigInt(bountyId));
    const resolveReceipt = await resolveTx.wait();

    const currentOwner = await nft.ownerOf(BigInt(claimId));
    let nftTransferTxHash = null;
    let finalNftOwner = currentOwner;

    let nextMinNonce = resolveTx.nonce + 1;
    if (currentOwner.toLowerCase() === operatorSigner.address.toLowerCase()) {
      const tNonce = await getFreshNonce(operatorSigner, nextMinNonce);
      const transferTx = await nft.transferFrom(operatorSigner.address, target, BigInt(claimId), { nonce: tNonce });
      const transferReceipt = await transferTx.wait();
      nftTransferTxHash = transferReceipt.hash;
      finalNftOwner = await nft.ownerOf(BigInt(claimId));
      nextMinNonce = transferTx.nonce + 1;
    }

    const sweep = await sweepOperatorEth({ operatorSigner, smartWalletAddress: target, minNonce: nextMinNonce });

    return {
      resolveTxHash: resolveReceipt.hash,
      nftAddress,
      nftTransferTxHash,
      finalNftOwner,
      sweepTxHash: sweep.txHash,
      sweptWei: sweep.sweptWei.toString(),
    };
  }

  /**
   * Cancel bounty (solo or open) and immediately sweep 100% of refunded ETH back to Smart Wallet.
   */
  async function cancelBountyAndSweep({
    operatorSigner,
    poidhAddress,
    bountyId,
    isOpenBounty,
    smartWalletAddress,
  }) {
    const target = ethers.getAddress(smartWalletAddress);
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, operatorSigner);
    const tx = isOpenBounty
      ? await poidh.cancelOpenBounty(BigInt(bountyId))
      : await poidh.cancelSoloBounty(BigInt(bountyId));
    const receipt = await tx.wait();
    const sweep = await sweepOperatorEth({ operatorSigner, smartWalletAddress: target });
    return {
      cancelTxHash: receipt.hash,
      sweepTxHash: sweep.txHash,
      sweptWei: sweep.sweptWei.toString(),
    };
  }

  /**
   * Reads full live on-chain bounty state + claims + voting tracker + NFT owner.
   */
  async function readBountyOnChain(provider, poidhAddress, fallbackNftAddress, bountyId) {
    const poidh = new ethers.Contract(poidhAddress, POIDH_V3_ABI, provider);
    const nftAddress = await resolveNftAddress(poidh, fallbackNftAddress);
    const nft = new ethers.Contract(nftAddress, POIDH_NFT_ABI, provider);

    const b = await poidh.bounties(BigInt(bountyId));
    const [participants, participantAmounts] = await poidh.getParticipants(BigInt(bountyId));
    const isOpenBounty = participants.length > 0;
    const votingClaimId = Number(await poidh.bountyCurrentVotingClaim(BigInt(bountyId)));
    const vt = await poidh.bountyVotingTracker(BigInt(bountyId));

    let rawClaims = [];
    try {
      rawClaims = await poidh.getClaimsByBountyId(BigInt(bountyId), 0n);
    } catch (_) {
      rawClaims = [];
    }

    const claims = [];
    for (const c of rawClaims) {
      if (Number(c.id) === 0) continue;
      let nftOwner = null;
      let tokenUri = '';
      try {
        nftOwner = await nft.ownerOf(c.id);
        tokenUri = await nft.tokenURI(c.id);
      } catch (_) {
        // ignore
      }
      claims.push({
        id: Number(c.id),
        issuer: c.issuer,
        bountyId: Number(c.bountyId),
        name: c.name,
        description: c.description,
        createdAt: Number(c.createdAt),
        accepted: Boolean(c.accepted),
        nftOwner,
        tokenUri,
      });
    }

    let winningNftOwner = null;
    if (Number(b.claimId) > 0) {
      try {
        winningNftOwner = await nft.ownerOf(b.claimId);
      } catch (_) {
        // ignore
      }
    }

    return {
      id: Number(b.id),
      issuer: b.issuer,
      name: b.name,
      description: b.description,
      amountWei: b.amount.toString(),
      amountEth: ethers.formatEther(b.amount),
      claimer: b.claimer,
      isResolved: b.claimer.toLowerCase() !== ZERO_ADDR,
      createdAt: Number(b.createdAt),
      winningClaimId: Number(b.claimId),
      winningNftOwner,
      isOpenBounty,
      participants: participants.map((addr, idx) => ({
        address: addr,
        amountEth: ethers.formatEther(participantAmounts[idx] || 0n),
      })),
      votingClaimId,
      votingTracker: {
        yes: ethers.formatEther(vt.yes),
        no: ethers.formatEther(vt.no),
        deadline: Number(vt.deadline),
      },
      nftAddress,
      claims,
    };
  }

  return {
    ZERO_ADDR,
    CONTRACTS_CANNOT_CREATE_SELECTOR,
    POIDH_CHAINS,
    POIDH_V3_ABI,
    POIDH_NFT_ABI,
    EXAMPLE_DRAFT_CID,
    getChainById,
    getChainConfig,
    parseDraftInput,
    fetchDraft,
    getReadProvider,
    detectWalletMode,
    createSafeAppsBridge,
    buildSafeTxBuilderJson,
    encryptPrivateKey,
    decryptPrivateKey,
    resolveNftAddress,
    createBountyFromOperator,
    sweepOperatorEth,
    acceptSoloWinnerAndDeliver,
    submitOpenWinnerForVote,
    resolveOpenVoteAndDeliver,
    cancelBountyAndSweep,
    readBountyOnChain,
  };
});
