import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

Map<String, dynamic> parseSettingInputs(
  IList<SettingSpec> specs,
  IMap<String, SettingInput> inputs,
) {
  return {
    for (final spec in specs)
      spec.key: _parseSettingInput(spec, inputs[spec.key] ?? .empty),
  };
}

Object? _parseSettingInput(SettingSpec spec, SettingInput input) {
  return switch (spec.type) {
    .boolean => input.isEnabled,
    .number => num.tryParse(input.text) ?? spec.defaultValue,
    .string => input.text,
    .array || .object => _decodeJsonOrText(input.text),
  };
}

Object? _decodeJsonOrText(String text) {
  if (text.isEmpty) return null;

  try {
    return jsonDecode(text);
  } on FormatException {
    return text;
  }
}
