import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/filter_setting_specs.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/setting_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noQuery = '';

class SettingsForm extends StatefulWidget {
  const SettingsForm({
    required this.profile,
    required this.specs,
    required this.inputs,
    required this.savedInputs,
    required this.onInputChanged,
    super.key,
  });

  final Widget profile;
  final IList<SettingSpec> specs;
  final IMap<String, SettingInput> inputs;
  final IMap<String, SettingInput> savedInputs;
  final void Function(String settingKey, SettingInput input) onInputChanged;

  @override
  State<SettingsForm> createState() => _SettingsFormState();
}

class _SettingsFormState extends State<SettingsForm> {
  String _query = _noQuery;
  bool _isAdvancedOpen = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final specs = filterSettingSpecs(widget.specs, _query);

    return CustomScrollView(
      slivers: [
        SliverToBoxAdapter(child: widget.profile),
        SliverPadding(
          padding: .symmetric(vertical: theme.spacing.s3),
          sliver: SliverToBoxAdapter(
            child: Align(
              alignment: .centerLeft,
              child: Semantics(
                expanded: _isAdvancedOpen,
                child: TextButton.icon(
                  onPressed: () =>
                      setState(() => _isAdvancedOpen = !_isAdvancedOpen),
                  icon: Icon(
                    _isAdvancedOpen ? Icons.expand_more : Icons.chevron_right,
                  ),
                  label: Text(l10n.advancedSettings),
                ),
              ),
            ),
          ),
        ),
        if (_isAdvancedOpen) ...[
          SliverToBoxAdapter(
            child: TextField(
              onChanged: (query) => setState(() => _query = query),
              decoration: InputDecoration(
                hintText: l10n.settingsSearch,
                prefixIcon: const Icon(Icons.search),
              ),
            ),
          ),
          SliverPadding(
            padding: .only(top: theme.spacing.s3),
            sliver: specs.isEmpty
                ? SliverToBoxAdapter(
                    child: Text(
                      l10n.settingsSearchEmpty,
                      textAlign: .center,
                      style: theme.textStyles.body(
                        color: theme.colors.mutedForeground,
                      ),
                    ),
                  )
                : DecoratedSliver(
                    decoration: theme.surfaces.well(
                      radius: ThemeSurfaces.panelRadius,
                    ),
                    sliver: SliverList.separated(
                      itemCount: specs.length,
                      separatorBuilder: (_, _) => const Divider(),
                      itemBuilder: (_, index) {
                        final spec = specs[index];
                        final input = widget.inputs[spec.key] ?? .empty;

                        return SettingField(
                          key: ValueKey(spec.key),
                          spec: spec,
                          input: input,
                          isChanged: input != widget.savedInputs[spec.key],
                          onChanged: (newInput) =>
                              widget.onInputChanged(spec.key, newInput),
                        );
                      },
                    ),
                  ),
          ),
        ],
      ],
    );
  }
}
