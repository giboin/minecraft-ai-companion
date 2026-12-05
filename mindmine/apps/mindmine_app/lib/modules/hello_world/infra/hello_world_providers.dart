import 'package:mindmine/shared/services/local_storage/local_storage_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'hello_world_providers.g.dart';

@riverpod
String helloWorld(Ref _) => 'Hello world';

@riverpod
class HelloCount extends _$HelloCount {
  @override
  int build() => ref.watch(localStorageServiceProvider).readHelloCount();

  void increment() {
    state++;
    ref.read(localStorageServiceProvider).writeHelloCount(state);
  }
}
