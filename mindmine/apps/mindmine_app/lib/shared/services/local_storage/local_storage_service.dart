import 'package:mmkv/mmkv.dart';

const _helloCountKey = 'hello_count';

class LocalStorageService {
  LocalStorageService._();

  static final instance = LocalStorageService._();

  late final MMKV _storage = MMKV.defaultMMKV();

  Future<void> initialize() => MMKV.initialize();

  int readHelloCount() => _storage.decodeInt(_helloCountKey);

  void writeHelloCount(int count) => _storage.encodeInt(_helloCountKey, count);

  void clear() => _storage.clearAll();
}
