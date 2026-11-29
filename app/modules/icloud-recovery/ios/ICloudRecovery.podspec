Pod::Spec.new do |s|
  s.name = 'ICloudRecovery'
  s.version = '1.0.0'
  s.summary = 'Dymini Notes vault recovery through iCloud Keychain'
  s.homepage = 'https://github.com/vantanminh/notes'
  s.license = { :type => 'Proprietary' }
  s.author = 'Dymini'
  s.source = { :git => 'https://github.com/vantanminh/notes.git' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Security'
  s.source_files = '*.swift'
end
