import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/l10n/gen/app_localizations.dart';

extension AxisNames on AppLocalizations {
  IList<String> get structureAxes =>
      [structureAxisRight, structureAxisUp, structureAxisFar].lock;
}
