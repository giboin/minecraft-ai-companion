import 'package:collection/collection.dart';
import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

class ModelSources with EquatableMixin {
  const ModelSources({
    required this.guideUri,
    required this.knownModels,
    required this.servers,
    required this.services,
  });

  final Uri? guideUri;
  final IList<KnownModel> knownModels;
  final IList<ModelServerKind> servers;
  final IList<ModelService> services;

  KnownModel? get recommendedModel =>
      knownModels.firstWhereOrNull((known) => known.isRecommended);

  @override
  List<Object?> get props => [guideUri, knownModels, servers, services];
}

class KnownModel with EquatableMixin {
  const KnownModel({
    required this.name,
    required this.label,
    required this.isRecommended,
    required this.isSmarter,
    required this.isSlower,
    required this.memoryGigabytes,
    required this.file,
  });

  final String name;
  final String label;
  final bool isRecommended;
  final bool isSmarter;
  final bool isSlower;
  final int? memoryGigabytes;
  final KnownModelFile? file;

  @override
  List<Object?> get props => [
    name,
    label,
    isRecommended,
    isSmarter,
    isSlower,
    memoryGigabytes,
    file,
  ];
}

class KnownModelFile with EquatableMixin {
  const KnownModelFile({
    required this.uri,
    required this.fileName,
    required this.modelName,
    required this.bytes,
  });

  final Uri uri;
  final String fileName;
  final String modelName;
  final int bytes;

  bool isFileOf(String localModelName) =>
      modelName.toLowerCase() == localModelName.toLowerCase();

  @override
  List<Object?> get props => [uri, fileName, modelName, bytes];
}

class ModelServerKind with EquatableMixin {
  const ModelServerKind({
    required this.id,
    required this.name,
    required this.address,
  });

  final String id;
  final String? name;
  final String address;

  @override
  List<Object?> get props => [id, name, address];
}

class ModelService with EquatableMixin {
  const ModelService({
    required this.api,
    required this.name,
    required this.modelHint,
  });

  final String api;
  final String name;
  final String modelHint;

  @override
  List<Object?> get props => [api, name, modelHint];
}
