import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'local_storage_providers.g.dart';

@riverpod
LocalStorageService localStorageService(Ref _) => .instance;
