import 'package:equatable/equatable.dart';

const _noText = '';

class SettingInput with EquatableMixin {
  const SettingInput.boolean({required this.isEnabled}) : text = _noText;

  const SettingInput.text(this.text) : isEnabled = false;

  static const empty = SettingInput.text(_noText);

  final bool isEnabled;
  final String text;

  @override
  List<Object?> get props => [isEnabled, text];
}
