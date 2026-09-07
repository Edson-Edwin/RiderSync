import re

path = "M876.605 0 L876.605 100 L876.605 250 C 776.605 250, 776.605 100, 876.605 100 C 976.605 100, 976.605 200, 876.605 200 C 926.605 200, 956.605 250, 956.605 300 C 956.605 350, 876.605 350, 876.605 394.131 C788.982 335.917 696.198 358.139 691.836 416.303C685.453 501.424 853.722 498.43 941.95 409.714C1016.1 335.156 1008.64 186.907 906.167 142.846C807.014 100.212 712.699 198.494 789.049 245.127C889.053 306.207 986.062 116.979 840.548 43.3233C743.932 -5.58141 678.027 57.1682 672.279 112.188C666.53 167.208 712.538 172.943 736.353 163.088C760.167 153.234 764.14 120.924 746.651 93.3868C717.461 47.4252 638.894 77.8642 601.018 116.979C568.164 150.908 557 201.079 576.467 246.924C593.342 286.664 630.24 310.55 671.68 302.614C756.114 286.446 729.747 206.546 681.86 186.442C630.54 164.898 492 209.318 495.026 287.644C496.837 334.494 518.402 366.466 582.455 367.287C680.013 368.538 771.538 299.456 898.634 292.434C1007.02 286.446 1192.67 309.384 1242.36 382.258C1266.99 418.39 1273.65 443.108 1247.75 474.477C1217.32 511.33 1149.4 511.259 1096.84 466.093C1044.29 420.928 1029.14 380.576 1033.97 324.172C1038.31 273.428 1069.55 228.986 1117.2 216.384C1152.2 207.128 1188.29 213.629 1194.45 245.127C1201.49 281.062 1132.22 280.104 1100.44 272.673C1065.32 264.464 1044.22 234.837 1032.77 201.413C1019.29 162.061 1029.71 131.126 1056.44 100.965C1086.19 67.4032 1143.96 54.5526 1175.78 86.1513C1207.02 117.17 1186.81 143.379 1156.22 166.691C1112.57 199.959 1052.57 186.238 999.784 155.164C957.312 130.164 899.171 63.7054 931.284 26.3214C952.068 2.12513 996.288 3.87363 1007.22 43.58C1018.15 83.2749 1003.56 122.644 975.969 163.376C948.377 204.107 907.272 255.122 913.558 321.045C919.727 385.734 990.968 497.068 1063.84 503.35C1111.46 507.456 1166.79 511.984 1175.68 464.527C1191.52 379.956 1101.26 334.985 1030.29 377.017C971.109 412.064 956.297 483.647 953.797 561.655C947.587 755.413 1197.56 941.828 936.039 1140.66C745.771 1285.32 321.926 950.737 134.536 1202.19C-6.68295 1391.68 -53.4837 1655.38 131.935 1760.5C478.381 1956.91 1124.19 1515 1201.28 1997.83C1273.66 2451.23 100.805 1864.7 303.794 2668.89"

# We want to shift X coordinates by +300 for the part of the path where it's writing the R and the loops in the Hero section.
# The user wants it to go to the right side *after* writing the R.
# So the R can stay where it is (or move a bit right), and then the line shoots right.
# Let's say the R is shifted +100 right, and the rest of the Hero section is shifted +300.
# Actually, if the R is at X=876, it's pretty central-right.
# After the R (which ends at Y=394), the path continues with C788...
# If we add +350 to all X coordinates for Y < 800 (except the R).
# Let's parse all X,Y pairs.

parts = re.split(r'([MCLZ])', path)
new_path = ""
for p in parts:
    if p in ['M', 'C', 'L', 'Z']:
        new_path += p
    else:
        coords = [c for c in p.replace(',', ' ').split() if c]
        if not coords:
            continue
        new_coords = []
        for i in range(0, len(coords), 2):
            x = float(coords[i])
            y = float(coords[i+1])
            # If Y is in the Hero section (Y > 0 and Y < 800) and it's after the R (meaning X was < 1000 in original)
            # Actually, let's just shift EVERYTHING before Y=900 to the right by +350.
            if y < 900:
                x += 350
            new_coords.append(f"{x} {y}")
        
        # But wait! The transition from Y=899 to Y=901 will be a massive jump if we abruptly stop shifting at Y=900!
        # Let's interpolate the shift between Y=500 and Y=1000.
        new_coords2 = []
        for i in range(0, len(coords), 2):
            x = float(coords[i])
            y = float(coords[i+1])
            
            shift = 0
            if y <= 500:
                shift = 300 # Shift Hero section 300px right
            elif y > 500 and y < 1000:
                # Interpolate from 300 to 0
                shift = 300 * (1 - (y - 500)/500.0)
            else:
                shift = 0
                
            x += shift
            new_coords2.append(f"{x:.3f} {y:.3f}")
        
        # Format the coordinates back with commas for C commands if needed, or just spaces
        new_path += " " + " ".join(new_coords2)

print(new_path)
