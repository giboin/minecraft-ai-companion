import 'package:mindmine/modules/local_model/domain/models/bots_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';

const _defaultModelName = 'andy-4.2';

BotsModel adaptBotsModel(Object? json) {
  final answer = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};

  return BotsModel(
    choice: _adaptChoice(answer['choice']),
    hasKey: answer['has_key'] == true,
  );
}

ModelChoice _adaptChoice(Object? json) {
  final choice = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};
  final model = choice['model'];
  final modelName = model is String ? model : _defaultModelName;

  return switch ((choice['source'], choice['url'], choice['api'])) {
    ('server', final String address, _) => ServerModelChoice(
      address: address,
      modelName: modelName,
    ),
    ('service', _, final String api) => ServiceModelChoice(
      api: api,
      modelName: modelName,
    ),
    _ => AppModelChoice(modelName: modelName),
  };
}

Map<String, dynamic> modelChoiceToJson(ModelChoice choice) => switch (choice) {
  AppModelChoice(:final modelName) => {'source': 'app', 'model': modelName},
  ServerModelChoice(:final address, :final modelName) => {
    'source': 'server',
    'model': modelName,
    'url': address,
  },
  ServiceModelChoice(:final api, :final modelName) => {
    'source': 'service',
    'model': modelName,
    'api': api,
  },
};
