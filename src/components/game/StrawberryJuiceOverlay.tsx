import React, { useEffect } from 'react';
import { Animated, Image } from 'react-native';
import { appStyles as styles } from '../../App.styles';
import { strawberryJuiceImage } from '../../assets/images/strawberryJuiceAsset';
import { useStrawberryJuiceEffect } from '../../hooks/useStrawberryJuiceEffect';

const StrawberryJuiceOverlay = ({ trigger }: { trigger: number }) => {
  const { showStrawberryJuice, juiceScale, juiceOpacity, handleShowJuice } = useStrawberryJuiceEffect();
  useEffect(() => {handleShowJuice(trigger > 0);}, [trigger, handleShowJuice]);
  if (!showStrawberryJuice) {return null;}
  return (
    <Animated.View testID="strawberry-juice" style={[styles.juiceOverlay, { opacity: juiceOpacity, transform: [{ scale: juiceScale }] }]}>
      <Image source={strawberryJuiceImage} style={styles.juiceImage} resizeMode="cover" accessible={false} />
    </Animated.View>
  );
};

export default StrawberryJuiceOverlay;
