import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

const profileSettingKey = 'profile';
const _noDescription = '';

IList<SettingSpec> adaptSettingSpecs(String text) {
  final json = jsonDecode(text);

  return json is Map<String, dynamic>
      ? json.entries
            .where((entry) => entry.key != profileSettingKey)
            .map((entry) => _adaptSettingSpec(entry.key, entry.value))
            .toIList()
      : const IList.empty();
}

SettingSpec _adaptSettingSpec(String key, Object? json) {
  final spec = json is Map<String, dynamic> ? json : const <String, dynamic>{};
  final label = spec['label'];
  final description = spec['description'];
  final options = spec['options'];

  return SettingSpec(
    key: key,
    label: label is String ? label : key,
    type: switch (spec['type']) {
      'boolean' => .boolean,
      'number' => .number,
      'array' => .array,
      'object' => .object,
      _ => .string,
    },
    description: description is String ? description : _noDescription,
    defaultValue: spec['default'],
    options: options is List
        ? options.whereType<String>().toIList()
        : const IList.empty(),
  );
}
