import ExpoModulesCore
import Foundation
import Security

public final class ICloudRecoveryModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ICloudRecovery")

    AsyncFunction("getKey") { (vault: String) -> String? in
      try self.readKey(vault)?.base64EncodedString()
    }

    AsyncFunction("saveKey") { (vault: String, encodedKey: String) in
      guard let key = Data(base64Encoded: encodedKey), key.count == 32 else {
        throw RecoveryKeyException()
      }

      var attributes = self.query(vault)
      attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
      attributes[kSecValueData as String] = key
      let status = SecItemAdd(attributes as CFDictionary, nil)
      if status == errSecSuccess { return }
      // Multiple devices may opt in. A vault's recovery key is immutable.
      if status == errSecDuplicateItem, try self.readKey(vault) == key { return }
      throw RecoveryKeyException()
    }

    AsyncFunction("removeKey") { (vault: String) in
      let status = SecItemDelete(self.query(vault) as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw RecoveryKeyException()
      }
    }
  }

  private func query(_ vault: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "com.dymini.notes.vault-recovery.v1",
      kSecAttrAccount as String: vault,
      kSecAttrSynchronizable as String: true
    ]
  }

  private func readKey(_ vault: String) throws -> Data? {
    var attributes = query(vault)
    attributes[kSecReturnData as String] = true
    attributes[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(attributes as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let key = result as? Data, key.count == 32 else {
      throw RecoveryKeyException()
    }
    return key
  }
}

private final class RecoveryKeyException: Exception {
  override var reason: String { "Could not access the iCloud recovery key." }
}
