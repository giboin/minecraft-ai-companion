import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:mindmine/app/navigation/go_router_builder.dart';
import 'package:mindmine/app/navigation/routes.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:mindmine/modules/bot_server/view/bot_server_gate.dart';
import 'package:mindmine/modules/cheatcodes/view/cheatcodes_screen.dart';
import 'package:mindmine/modules/hello_world/view/hello_world_screen.dart';
import 'package:mindmine/modules/local_model/view/local_model_gate.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_pages.dart';
import 'package:mindmine/modules/patterns/view/patterns_screen.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'router.g.dart';

@riverpod
GoRouter router(Ref ref, {String? initialLocation}) {
  final routingConfigNotifier = ValueNotifier(ref.read(routingConfigProvider));

  ref
    ..listen<RoutingConfig>(routingConfigProvider, (_, newConfig) {
      routingConfigNotifier.value = newConfig;
    })
    ..onDispose(routingConfigNotifier.dispose);

  return GoRouter.routingConfig(
    initialLocation: initialLocation ?? Routes.initial,
    routingConfig: routingConfigNotifier,
    onException: (_, _, router) => router.go(Routes.initial),
  );
}

@riverpod
RoutingConfig routingConfig(Ref ref) {
  final _goRoute = ref.watch(goRouteBuilderProvider);

  return RoutingConfig(
    routes: [
      _goRoute(path: Routes.initial, redirect: (_, _) => Routes.home.location),
      _goRoute(
        path: Routes.home.path,
        builder: (context, state) => BotServerGate(
          child: LocalModelGate(
            builder: (modelStatus) => AgentsScreen(
              modelStatus: modelStatus,
              patternsPane: (agentNames, leading) =>
                  PatternsScreen(agentNames: agentNames, leading: leading),
              agentPatterns: (agentName, agentNames) =>
                  PatternPages(agentName: agentName, agentNames: agentNames),
            ),
          ),
        ),
        routes: [
          _goRoute(
            path: Routes.cheatCodes.path,
            builder: (context, state) => const CheatcodesScreen(),
            routes: [
              _goRoute(
                path: Routes.helloWorld.path,
                builder: (context, state) => const HelloWorldScreen(),
              ),
            ].lock,
          ),
        ].lock,
      ),
    ],
  );
}
