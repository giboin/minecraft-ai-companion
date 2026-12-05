import 'package:analysis_server_plugin/plugin.dart';
import 'package:analysis_server_plugin/registry.dart';
import 'package:mindmine_lints/src/animate_on_complete_with_target.dart';
import 'package:mindmine_lints/src/animations_read_disable_animations.dart';
import 'package:mindmine_lints/src/async_value_names.dart';
import 'package:mindmine_lints/src/avoid_comments.dart';
import 'package:mindmine_lints/src/no_asserts.dart';
import 'package:mindmine_lints/src/no_mutable_collection_types.dart';
import 'package:mindmine_lints/src/no_mutating_loops.dart';
import 'package:mindmine_lints/src/no_widget_functions.dart';
import 'package:mindmine_lints/src/theme_and_l10n_variables.dart';

final plugin = MindmineLintsPlugin();

class MindmineLintsPlugin extends Plugin {
  @override
  String get name => 'mindmine_lints';

  @override
  void register(PluginRegistry registry) {
    registry
      ..registerWarningRule(AnimateOnCompleteWithTarget())
      ..registerWarningRule(AnimationsReadDisableAnimations())
      ..registerWarningRule(AsyncValueNames())
      ..registerWarningRule(AvoidComments())
      ..registerWarningRule(NoAsserts())
      ..registerWarningRule(NoMutableCollectionTypes())
      ..registerWarningRule(NoMutatingLoops())
      ..registerWarningRule(NoWidgetFunctions())
      ..registerWarningRule(ThemeAndL10nVariables());
  }
}
