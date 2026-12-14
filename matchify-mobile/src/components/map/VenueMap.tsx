import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import { Text } from '@/components/ui/Text';
import { APP_VERSION, WEB_URL } from '@/lib/config';
import { useTheme } from '@/theme/ThemeProvider';
import { mapPage, readMessage, showScript, type GeoBounds, type GeoPoint, type MapView } from './page';

interface VenueMapProps extends MapView {
  label: string;
  onPin?: (id: string) => void;
  /** The map itself was tapped, not a pin. */
  onMap?: () => void;
  /** The person moved the map: what it shows now. */
  onArea?: (bounds: GeoBounds) => void;
  /** A picture of one place: it doesn't move under the finger. */
  still?: boolean;
  center?: GeoPoint;
  style?: StyleProp<ViewStyle>;
}

export function VenueMap({ label, onPin, onMap, onArea, still, center, style, pins, selectedId, origin, radiusKm, fit }: VenueMapProps) {
  const { colors, isDark } = useTheme();
  const web = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The start position only matters when the page is made; moving the map later is show()'s work.
  const [start] = useState(center);
  const html = useMemo(() => mapPage({ colors, dark: isDark, still, center: start }), [colors, isDark, still, start]);
  const script = showScript({ pins, selectedId, origin, radiusKm, fit });
  useEffect(() => {
    if (ready) web.current?.injectJavaScript(script);
  }, [ready, script]);

  if (failed) {
    return (
      <View style={[{ alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: colors.surfaceRaised }, style]}>
        <Text color="textMuted">The map couldn’t load. Go back and try again.</Text>
      </View>
    );
  }
  return (
    <View accessibilityLabel={label} style={[{ overflow: 'hidden', backgroundColor: colors.surfaceRaised }, style]} pointerEvents={still ? 'none' : 'auto'}>
      <WebView<object>
        // A new page when the theme changes; it says "ready" again and gets the pins again.
        key={isDark ? 'dark' : 'light'}
        ref={web}
        testID="map"
        // OpenStreetMap asks apps to say who they are: the address and the name go with each tile request.
        source={{ html, baseUrl: WEB_URL }}
        applicationNameForUserAgent={`MatchifyApp/${APP_VERSION}`}
        originWhitelist={['*']}
        onLoadStart={() => setReady(false)}
        onMessage={(e) => {
          const m = readMessage(e.nativeEvent.data);
          if (m?.type === 'ready') setReady(true);
          if (m?.type === 'pin') onPin?.(m.id);
          if (m?.type === 'map') onMap?.();
          if (m?.type === 'area') onArea?.(m.bounds);
        }}
        // Only the map's own page opens here; the OpenStreetMap credit opens in the browser.
        onShouldStartLoadWithRequest={({ url }) => {
          if (url === 'about:blank' || url.startsWith('data:') || url.replace(/\/$/, '') === WEB_URL) return true;
          if (url.startsWith('https://www.openstreetmap.org/')) void Linking.openURL(url).catch(() => undefined);
          return false;
        }}
        onRenderProcessGone={() => setFailed(true)}
        setSupportMultipleWindows={false}
        domStorageEnabled={false}
        allowFileAccess={false}
        geolocationEnabled={false}
        overScrollMode="never"
        style={{ backgroundColor: 'transparent' }}
      />
    </View>
  );
}
