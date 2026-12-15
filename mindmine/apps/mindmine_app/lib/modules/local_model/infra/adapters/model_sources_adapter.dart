import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';

const _noModelHint = '';

ModelSources adaptModelSources(String text) {
  final json = jsonDecode(text);
  final sources = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};
  final guide = sources['guide'];

  return ModelSources(
    guideUri: guide is String ? Uri.tryParse(guide) : null,
    knownModels: _entries(sources['models'], _adaptKnownModel),
    servers: _entries(sources['servers'], _adaptServerKind),
    services: _entries(sources['services'], _adaptService),
  );
}

IList<T> _entries<T extends Object>(
  Object? json,
  T? Function(Map<String, dynamic>) adapt,
) => json is List
    ? json.whereType<Map<String, dynamic>>().map(adapt).nonNulls.toIList()
    : IList<T>.empty();

KnownModel? _adaptKnownModel(Map<String, dynamic> json) {
  final name = json['name'];
  final label = json['label'];
  final memory = json['memory_gb'];

  return name is String
      ? KnownModel(
          name: name,
          label: label is String ? label : name,
          isRecommended: json['recommended'] == true,
          isSmarter: json['smarter'] == true,
          isSlower: json['slower'] == true,
          memoryGigabytes: memory is int ? memory : null,
          file: _adaptKnownModelFile(json),
        )
      : null;
}

KnownModelFile? _adaptKnownModelFile(Map<String, dynamic> json) {
  final url = json['url'];
  final bytes = json['bytes'];
  final uri = url is String ? Uri.tryParse(url) : null;
  final fileName = uri?.pathSegments.lastOrNull;

  return uri == null || fileName == null || fileName.isEmpty || bytes is! int
      ? null
      : KnownModelFile(
          uri: uri,
          fileName: fileName,
          modelName: modelNameOfFile(fileName),
          bytes: bytes,
        );
}

ModelServerKind? _adaptServerKind(Map<String, dynamic> json) {
  final id = json['id'];
  final name = json['name'];
  final address = json['url'];

  return id is String && address is String
      ? ModelServerKind(
          id: id,
          name: name is String ? name : null,
          address: address,
        )
      : null;
}

ModelService? _adaptService(Map<String, dynamic> json) {
  final api = json['api'];
  final name = json['name'];
  final hint = json['hint'];

  return api is String && name is String
      ? ModelService(
          api: api,
          name: name,
          modelHint: hint is String ? hint : _noModelHint,
        )
      : null;
}

class ServerModelsException implements Exception {
  const ServerModelsException(this.message);

  final String message;

  @override
  String toString() => message;
}

IList<String> adaptServerModels(Object? json) {
  final answer = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};
  final models = answer['models'];
  final error = answer['error'];
  if (models is! List) {
    throw ServerModelsException(error is String ? error : 'No answer');
  }

  return models.whereType<String>().toIList();
}
