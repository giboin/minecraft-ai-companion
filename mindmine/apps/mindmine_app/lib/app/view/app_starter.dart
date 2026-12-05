import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:init/init.dart';
import 'package:mindmine/app/view/app.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AppStarter extends StatefulWidget {
  const AppStarter({required this.initializeApp, super.key});

  final Future<ProviderContainer> Function() initializeApp;

  @override
  State<AppStarter> createState() => _AppStarterState();
}

class _AppStarterState extends State<AppStarter> {
  Future<ProviderContainer>? _container;
  final WidgetsBindingObserver _widgetsBindingObserver =
      _AcceptAllDeeplinkWidgetsBindingObserver();

  @override
  void initState() {
    super.initState();
    _container = widget.initializeApp();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // Accept all deep links now, else the OS opens them in the browser.
    WidgetsBinding.instance.addObserver(_widgetsBindingObserver);
  }

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: appTheme.colors.background,
      child: FutureBuilder(
        future: _container,
        builder: (context, snapshot) {
          final container = snapshot.data;

          return container != null
              ? Init(
                  onInit: () => WidgetsBinding.instance.removeObserver(
                    _widgetsBindingObserver,
                  ),
                  child: UncontrolledProviderScope(
                    container: container,
                    child: const App(),
                  ),
                )
              : const IgnorePointer(
                  child: Center(child: CircularProgressIndicator()),
                );
        },
      ),
    );
  }
}

class _AcceptAllDeeplinkWidgetsBindingObserver extends WidgetsBindingObserver {
  @override
  Future<bool> didPushRouteInformation(
    RouteInformation routeInformation,
  ) async {
    return true;
  }
}
