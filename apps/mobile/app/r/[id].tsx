import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { PUBLIC_NOTE, REQUEST_SEES_NOTE } from '@trustphoto/shared';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { type, usePalette } from '@/constants/theme';
import { ApiError } from '@/lib/api';
import { readRequest, startRequest, type ActiveRequest } from '@/lib/request';

/** Back to the camera, which is the first screen (or in its place, when a link started the app here). */
const toCamera = () => router.dismissTo('/');

/**
 * Where a request link (trustphoto://r/<id>) lands. Any page can hold such a
 * link, so nothing starts by itself: the screen shows the request, and the
 * person chooses.
 */
export default function RequestScreen() {
  const palette = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [request, setRequest] = useState<ActiveRequest | null>(null);
  const [problem, setProblem] = useState<{ message: string; retry: boolean } | null>(null);

  // The person can leave before the request loaded: say nothing after that.
  const shown = useRef(true);
  useEffect(() => () => void (shown.current = false), []);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const found = await readRequest(String(id));
      if (shown.current) setRequest(found);
    } catch (err) {
      if (!shown.current) return;
      // A request that does not exist or is closed stays that way; anything else can be a bad connection.
      const next =
        err instanceof ApiError && (err.code === 'request_not_found' || err.code === 'request_closed')
          ? { message: err.message, retry: false }
          : { message: 'The request did not load. Check the connection and try again.', retry: true };
      setProblem(next);
      AccessibilityInfo.announceForAccessibility(`Request not opened. ${next.message}`);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <ScrollView style={{ backgroundColor: palette.background }} contentContainerStyle={styles.screen}>
      {problem ? (
        <>
          <Icon name="warning" size={48} color={palette.secondaryLabel} />
          <Text style={[type.title3, styles.center, { color: palette.label }]} accessibilityRole="header">
            Request Not Opened
          </Text>
          <Text style={[type.body, styles.center, { color: palette.secondaryLabel }]}>{problem.message}</Text>
          <View style={styles.actions}>
            {problem.retry ? <Button palette={palette} title="Try Again" icon="retry" onPress={load} /> : null}
            <Button palette={palette} variant={problem.retry ? 'tinted' : 'filled'} title="Open the Camera" icon="camera" onPress={toCamera} />
          </View>
        </>
      ) : request ? (
        <>
          <Icon name="camera" size={48} color={palette.secondaryLabel} />
          <Text style={[type.title3, styles.center, { color: palette.label }]} accessibilityRole="header">
            Someone Asks for a Photo
          </Text>
          {request.note ? (
            <>
              <Text style={[type.footnote, styles.center, { color: palette.secondaryLabel }]}>They wrote:</Text>
              <Text style={[type.title3, styles.center, { color: palette.label }]}>“{request.note}”</Text>
            </>
          ) : null}
          <Text style={[type.body, styles.center, { color: palette.secondaryLabel }]}>{REQUEST_SEES_NOTE}</Text>
          <Text style={[type.footnote, styles.center, { color: palette.secondaryLabel }]}>{PUBLIC_NOTE}</Text>
          <View style={styles.actions}>
            <Button
              palette={palette}
              title="Take the Photo"
              icon="camera"
              onPress={() => {
                startRequest(request);
                toCamera();
              }}
            />
            <Button palette={palette} variant="plain" title="Not Now" onPress={() => (router.canGoBack() ? router.back() : toCamera())} />
          </View>
        </>
      ) : (
        <>
          <ActivityIndicator size="large" color={palette.secondaryLabel} />
          <Text style={[type.body, styles.center, { color: palette.secondaryLabel }]}>Opening the request…</Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 32, paddingVertical: 32 },
  center: { textAlign: 'center', maxWidth: 320 },
  actions: { alignSelf: 'stretch', gap: 10, marginTop: 12 },
});
