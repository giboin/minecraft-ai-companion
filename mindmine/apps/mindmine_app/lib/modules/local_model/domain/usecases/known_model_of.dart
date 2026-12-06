import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';

KnownModel? knownModelOf(IList<KnownModel> knownModels, String fileName) {
  final lowerFileName = fileName.toLowerCase();

  return knownModels.firstWhereOrNull(
    (known) => lowerFileName.startsWith(known.name.toLowerCase()),
  );
}
