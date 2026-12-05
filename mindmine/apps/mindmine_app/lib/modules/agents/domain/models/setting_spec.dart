import 'package:equatable/equatable.dart';

enum SettingType { boolean, number, string, array, object }

class SettingSpec with EquatableMixin {
  const SettingSpec({
    required this.key,
    required this.type,
    required this.description,
    required this.defaultValue,
  });

  final String key;
  final SettingType type;
  final String description;
  // ignore: no-object-declaration, a default value is any JSON value
  final Object? defaultValue;

  @override
  List<Object?> get props => [key, type, description, defaultValue];
}
