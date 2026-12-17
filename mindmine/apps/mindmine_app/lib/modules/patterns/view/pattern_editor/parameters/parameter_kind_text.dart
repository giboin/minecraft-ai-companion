import 'package:mindmine/l10n/gen/app_localizations.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';

extension ParameterKindText on ParameterKind {
  String label(AppLocalizations l10n) => switch (this) {
    .number => l10n.parameterKindNumber,
    .choice => l10n.parameterKindChoice,
    .flag => l10n.parameterKindFlag,
  };
}
