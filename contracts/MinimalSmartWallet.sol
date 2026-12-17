// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * MinimalSmartWallet — Real smart contract wallet (Safe/ERC-4337 style) used to test
 * POIDH V3 compatibility on a Base Mainnet fork.
 * Intentionally does NOT implement IERC721Receiver to prove PoidhClaimNFT's callback-free
 * transferFrom delivers winning NFTs directly to any smart contract wallet.
 */
contract MinimalSmartWallet {
    address public owner;

    event Executed(address indexed to, uint256 value, bytes data);

    constructor(address _owner) payable {
        owner = _owner;
    }

    receive() external payable {}

    function execute(address to, uint256 value, bytes calldata data) external returns (bytes memory) {
        require(msg.sender == owner, "ONLY_OWNER");
        (bool ok, bytes memory ret) = to.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        emit Executed(to, value, data);
        return ret;
    }
}
