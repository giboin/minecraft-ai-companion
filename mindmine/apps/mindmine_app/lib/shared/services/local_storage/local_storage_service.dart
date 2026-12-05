import 'package:mmkv/mmkv.dart';

const _helloCountKey = 'hello_count';
const _selectedModelNameKey = 'selected_model_name';

class LocalStorageService {
  LocalStorageService._();

  static final instance = LocalStorageService._();

  late final MMKV _storage = MMKV.defaultMMKV();

  Future<void> initialize() => MMKV.initialize();

  int readHelloCount() => _storage.decodeInt(_helloCountKey);

  void writeHelloCount(int count) => _storage.encodeInt(_helloCountKey, count);

  String? readSelectedModelName() =>
      _storage.decodeString(_selectedModelNameKey);

  void writeSelectedModelName(String name) =>
      _storage.encodeString(_selectedModelNameKey, name);

  void clear() => _storage.clearAll();
}
