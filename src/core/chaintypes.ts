import type { RegistryTypes } from "@polkadot/types/types";

/**
 * Custom Polkadot.js type registry & signedExtensions for pqchain.
 */
export const pqchainTypes: RegistryTypes = {
  PqPublicKey: "[u8; 1952]",
  PqSignature: {
    public_key: "PqPublicKey",
    signature: "[u8; 3309]",
  },
  PreDigest: {
    author_id: "AccountId32",
    declared_lock: "Option<([u8; 32], u32)>",
    extra_root: "[u8; 32]",
  },
};

export const pqchainSignedExtensions = {
  PqTxContext: {
    extrinsic: {},
    payload: {
      txContext: "[u8; 14]",
    },
  },
};
