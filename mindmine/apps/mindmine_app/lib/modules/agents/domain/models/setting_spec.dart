import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

enum SettingType { boolean, number, string, array, object }

class SettingSpec with EquatableMixin {
  const SettingSpec({
    required this.key,
    required this.label,
    required this.type,
    required this.description,
    required this.defaultValue,
    required this.options,
  });

  final String key;
  final String label;
  final SettingType type;
  final String description;
  // ignore: no-object-declaration, a default value is any JSON value
  final Object? defaultValue;
  final IList<String> options;

  @override
  List<Object?> get props => [
    key,
    label,
    type,
    description,
    defaultValue,
    options,
  ];
}
